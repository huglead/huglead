import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, migrationNames, selectRows, type SqlRow } from "../helpers/scratch-d1.js";
import { readSchema, seedGraph } from "./schema-graph.js";

const MIGRATION_NAME = /^\d+_campaign\.sql$/;
const TABLES_WITH_CAMPAIGN = ["lead", "product_query", "signal_grade"];
const COPIED_COLUMNS = [
  "campaignGoal",
  "createdAt",
  "exclusions",
  "icp",
  "keywordSuggestions",
  "keywords",
  "organizationId",
  "targetCompanySizes",
  "targetCompanyTypes",
  "targetIndustries",
  "targetLocations",
  "targetTitles",
  "trackedEvents",
  "updatedAt",
];

const PAUSED = {
  status: "paused",
  icp: "Studios that invoice late payers",
  campaignGoal: "Book a call",
  exclusions: '["agencies"]',
  keywords: '["late invoices"]',
  keywordSuggestions: '["unpaid work"]',
  targetCompanySizes: '["11-50"]',
  targetCompanyTypes: '["studio"]',
  targetIndustries: '["design"]',
  targetLocations: '["Lisbon"]',
  targetTitles: '["Studio owner"]',
  trackedEvents: '["job_change"]',
  updatedAt: "2026-02-03T04:05:06.000+00:00",
  version: 4,
};
const UNDECIDED = {
  status: "ready",
  exclusions: "[]",
  trackedEvents: null,
  updatedAt: "2026-03-04T05:06:07.000+00:00",
};

const STOPPED_BETA = {
  betaStartedAt: "2026-01-02T03:04:05.000+00:00",
  leadLimitReachedAt: "2026-02-03T04:05:06.000+00:00",
};

const FOUND_PERSON = {
  contactCheckedAt: "2026-02-04T05:06:07.000+00:00",
  contactClues: "hash-of-the-clues",
  contactMatched: 1,
  email: "robin@orbit.example",
};
const SEARCHED_LEAD = {
  contactFromSite: "orbit.example",
  contactRejected: '["hash-of-kim"]',
  contactSearchedAt: "2026-02-04T05:06:07.000+00:00",
  contactSearches: '{"clues":{"at":"2026-02-04T05:06:07.000Z","personId":null}}',
  linksCheckedAt: "2026-02-05T06:07:08.000+00:00",
  siteEmail: "hello@orbit.example",
  siteUrl: "https://orbit.example/",
};

const SEARCHES_EACH = 3;

let db: DatabaseSync;

function split(): { earlier: string[]; migration: string } {
  const names = migrationNames();
  const index = names.findIndex((name) => MIGRATION_NAME.test(name));
  const migration = names[index];

  if (migration === undefined) {
    throw new Error("The campaign migration is missing");
  }

  return { earlier: names.slice(0, index), migration };
}

function readRows(): Map<string, SqlRow[]> {
  return new Map(
    readSchema(db).tables.map((table) => [
      table,
      selectRows(db, `SELECT * FROM "${table}" ORDER BY rowid`),
    ]),
  );
}

function addMoreOf(table: string, uniqueColumns: readonly string[]): void {
  for (const row of selectRows(db, `SELECT * FROM "${table}"`)) {
    for (let copy = 1; copy < SEARCHES_EACH; copy += 1) {
      const values = { ...row };

      for (const column of uniqueColumns) {
        values[column] = `${String(row[column])}_${copy}`;
      }

      const names = Object.keys(values);
      db.prepare(
        `INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(", ")})
           VALUES (${names.map(() => "?").join(", ")})`,
      ).run(...Object.values(values));
    }
  }
}

beforeEach(() => {
  db = new DatabaseSync(":memory:");
});

afterEach(() => {
  db.close();
});

describe("the campaign migration", () => {
  it("keeps every row, and moves the settings of each product to its first campaign", () => {
    const { earlier, migration } = split();
    applyMigrations(db, earlier);
    const schema = readSchema(db);
    seedGraph(db, schema, "paused", {
      lead: SEARCHED_LEAD,
      organization: STOPPED_BETA,
      person: FOUND_PERSON,
      product: PAUSED,
    });
    seedGraph(db, schema, "undecided", { product: UNDECIDED });
    addMoreOf("signal_query", ["id", "fingerprint"]);
    addMoreOf("signal", ["id", "externalId"]);
    addMoreOf("product_query", ["id", "queryId"]);
    addMoreOf("signal_grade", ["id", "signalId"]);
    addMoreOf("lead", ["id", "personKey"]);
    addMoreOf("lead_event", ["id"]);
    const before = readRows();
    const products = before.get("product") ?? [];

    applyMigrations(db, [migration]);
    const { campaign, ...after } = Object.fromEntries(readRows());

    expect(products).toHaveLength(2);
    expect(after.organization).toMatchObject([
      STOPPED_BETA,
      { betaStartedAt: null, leadLimitReachedAt: null },
    ]);
    expect(before.get("lead_event")).toHaveLength(2 * SEARCHES_EACH);
    expect(after.person).toContainEqual(expect.objectContaining(FOUND_PERSON));
    expect(after.lead?.filter(({ siteUrl }) => siteUrl === SEARCHED_LEAD.siteUrl)).toEqual(
      Array.from({ length: SEARCHES_EACH }, () => expect.objectContaining(SEARCHED_LEAD)),
    );
    expect(after).toEqual(
      Object.fromEntries(
        [...before].map(([table, rows]) => {
          if (table === "product") {
            return [table, rows.map((row) => ({ ...row, status: "ready" }))];
          }

          return TABLES_WITH_CAMPAIGN.includes(table)
            ? [table, rows.map((row) => ({ ...row, campaignId: row.productId }))]
            : [table, rows];
        }),
      ),
    );
    expect(campaign).toEqual(
      products.map((product) => ({
        ...Object.fromEntries(COPIED_COLUMNS.map((column) => [column, product[column]])),
        id: product.id,
        productId: product.id,
        name: "Main campaign",
        status: product.status === "paused" ? "paused" : "active",
        version: 0,
      })),
    );
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
