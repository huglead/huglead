import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, migrationNames, selectRows, type SqlRow } from "../helpers/scratch-d1.js";
import { readSchema, seedGraph } from "./schema-graph.js";

const MIGRATION_NAME = /^\d+_campaign_messages\.sql$/;
const MOVED = ["messageMode", "painPoints", "tone", "voice"];

const SETTINGS = {
  own: {
    messageMode: "template",
    painPoints: '["clients pay late","wäre schön"]',
    tone: "direct",
    voice: "Bold; it's short",
  },
  ai: { messageMode: "ai", painPoints: "[]", tone: null, voice: "" },
};

let db: DatabaseSync;

function split(): { earlier: string[]; migration: string } {
  const names = migrationNames();
  const index = names.findIndex((name) => MIGRATION_NAME.test(name));
  const migration = names[index];

  if (migration === undefined) {
    throw new Error("The campaign messages migration is missing");
  }

  return { earlier: names.slice(0, index), migration };
}

function readRows(): Record<string, SqlRow[]> {
  return Object.fromEntries(
    readSchema(db).tables.map((table) => [
      table,
      selectRows(db, `SELECT * FROM "${table}" ORDER BY rowid`),
    ]),
  );
}

function productRowOf(products: readonly SqlRow[], { productId }: SqlRow): SqlRow {
  const product = products.find(({ id }) => id === productId);

  if (product === undefined) {
    throw new Error(`No product ${String(productId)}`);
  }

  return product;
}

function withoutId(row: SqlRow): SqlRow {
  return Object.fromEntries(Object.entries(row).filter(([column]) => column !== "id"));
}

function inOrder(rows: readonly SqlRow[]): SqlRow[] {
  const key = ({ campaignId, channel }: SqlRow) => `${String(campaignId)} ${String(channel)}`;
  return rows.toSorted((left, right) => key(left).localeCompare(key(right)));
}

beforeEach(() => {
  db = new DatabaseSync(":memory:");
});

afterEach(() => {
  db.close();
});

describe("the campaign messages migration", () => {
  it("gives every campaign the mode, tone, voice, pain points and templates of its product, and changes nothing else", () => {
    const { earlier, migration } = split();
    applyMigrations(db, earlier);
    const schema = readSchema(db);

    for (const [graph, { messageMode, painPoints, tone, voice }] of Object.entries(SETTINGS)) {
      const { rows } = seedGraph(db, schema, graph);
      db.prepare(
        `UPDATE "product" SET "messageMode" = ?, "painPoints" = ?, "tone" = ?, "voice" = ?
           WHERE "id" = ?`,
      ).run(messageMode, painPoints, tone, voice, rows.get("product")?.id ?? null);
      db.prepare(
        `INSERT INTO "message_template" (
             "id", "organizationId", "productId", "channel", "text", "instructions", "fixedText",
             "fixedSubject", "version", "createdAt", "updatedAt"
           )
           SELECT "id" || '.2', "organizationId", "productId", 'email', 'Hi {first_name};', 'Be brief',
             'Own words', 'A question', 5, '2026-02-03T04:05:06.000+00:00',
             '2026-03-04T05:06:07.000+00:00'
           FROM "message_template" WHERE "productId" = ?`,
      ).run(rows.get("product")?.id ?? null);
    }

    const before = readRows();
    const products = before.product ?? [];

    applyMigrations(db, [migration]);
    const { campaign, message_template: templates = [], ...after } = readRows();

    const { campaign: campaigns = [], message_template: stored = [], ...others } = before;
    expect(campaigns).toHaveLength(4);
    expect(stored).toHaveLength(4);
    expect(after).toEqual(others);
    expect(campaign).toEqual(
      campaigns.map((row) => {
        const product = productRowOf(products, row);
        return { ...row, ...Object.fromEntries(MOVED.map((name) => [name, product[name]])) };
      }),
    );
    expect(inOrder(templates).map(withoutId)).toEqual(
      inOrder(
        campaigns.flatMap(({ id, productId }) =>
          stored
            .filter((row) => row.productId === productId)
            .map((row) => ({ ...withoutId(row), campaignId: id ?? null })),
        ),
      ),
    );
    expect(templates.filter((row) => row.campaignId === row.productId)).toEqual(
      stored.map((row) => ({ ...row, campaignId: row.productId })),
    );
    expect(new Set(templates.map(({ id }) => id)).size).toBe(templates.length);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
