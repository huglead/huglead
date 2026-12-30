import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LeadRepository } from "../../src/repositories/lead.repository.js";
import { ProductQueryRepository } from "../../src/repositories/product-query.repository.js";
import { SignalGradeRepository } from "../../src/repositories/signal-grade.repository.js";
import {
  seedOrganization,
  seedProduct,
  seedQuery,
  seedSignal,
  seedSubscription,
} from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();
const PROPERTY_TIMEOUT_MS = 60_000;

const NOW = new Date("2026-06-20T07:00:00.000Z");
const OWNER = { organizationId: "t_1", productId: "p_1" };
const QUERIES = ["q_1", "q_2"];
const SIGNALS = ["s_1", "s_2", "s_3"];

const campaignId = fc.constantFrom("p_1", "c_2");
const queryId = fc.constantFrom(...QUERIES);
const work = fc.record({
  subscriptions: fc.array(fc.record({ campaignId, queryId }), { minLength: 1, maxLength: 6 }),
  linked: fc.uniqueArray(fc.record({ queryId, signalId: fc.constantFrom(...SIGNALS) }), {
    maxLength: 6,
    selector: (link) => `${link.queryId} ${link.signalId}`,
  }),
  leads: fc.array(
    fc.record({
      campaignId,
      personKey: fc.constantFrom("ada", "ben"),
      topScore: fc.integer({ min: 70, max: 100 }),
    }),
    { minLength: 1, maxLength: 6 },
  ),
});

function distinct(keys: readonly string[]): string[] {
  return [...new Set(keys)].toSorted();
}

async function twiceAtOnce(run: () => Promise<unknown>): Promise<void> {
  await Promise.all([run(), run()]);
}

describe("two jobs at once on D1", () => {
  it(
    "leave one subscription per campaign and search, one grade per campaign and post, one lead per person in the best campaign",
    async () => {
      const { client } = d1;
      const subscriptions = new ProductQueryRepository(client);
      const grades = new SignalGradeRepository(client);
      const leads = new LeadRepository(client);
      await seedOrganization(client, "t_1");
      await seedSubscription(client, "t_1");
      await seedProduct(client, "p_1", "t_1", { status: "ready" });
      await client.campaign.create({ data: { ...OWNER, id: "c_2", name: "Second" } });

      for (const id of QUERIES) {
        await seedQuery(client, id);
      }

      for (const id of SIGNALS) {
        await seedSignal(client, id, { postedAt: NOW });
      }

      await fc.assert(
        fc.asyncProperty(work, async ({ leads: found, linked, subscriptions: wanted }) => {
          await client.lead.deleteMany();
          await client.signalGrade.deleteMany();
          await client.productQuery.deleteMany();
          await client.querySignal.deleteMany();
          await client.querySignal.createMany({ data: linked });

          await twiceAtOnce(async () => {
            for (const pair of wanted) {
              await subscriptions.subscribe({ ...OWNER, ...pair, now: NOW, origin: "planned" });
            }
          });
          await twiceAtOnce(async () => {
            for (const query of QUERIES) {
              await grades.createPending({
                now: NOW,
                peopleLimit: { max: 0, since: NOW },
                postedAfter: NOW,
                previewEndsAfter: NOW,
                queryId: query,
              });
            }
          });
          await twiceAtOnce(async () => {
            for (const lead of found) {
              await leads.upsertForPerson({
                ...OWNER,
                ...lead,
                accountLimit: null,
                topSignalId: "s_1",
              });
            }
          });

          const pairs = distinct(wanted.map((pair) => `${pair.campaignId} ${pair.queryId}`));
          const subscribed = await client.productQuery.findMany();
          expect(
            subscribed.map((row) => `${String(row.campaignId)} ${row.queryId}`).toSorted(),
          ).toEqual(pairs);

          const posts = wanted.flatMap((pair) =>
            linked
              .filter((link) => link.queryId === pair.queryId)
              .map((link) => `${pair.campaignId} ${link.signalId}`),
          );
          const graded = await client.signalGrade.findMany();
          expect(
            graded.map((row) => `${String(row.campaignId)} ${row.signalId}`).toSorted(),
          ).toEqual(distinct(posts));

          const people = await client.lead.findMany();
          expect(people.map(({ personKey }) => personKey).toSorted()).toEqual(
            distinct(found.map(({ personKey }) => personKey)),
          );

          for (const { campaignId: takenBy, personKey, topScore } of people) {
            const ofPerson = found.filter((lead) => lead.personKey === personKey);
            const best = Math.max(...ofPerson.map((lead) => lead.topScore));
            expect(topScore).toBe(best);
            expect(
              ofPerson.filter((lead) => lead.topScore === best).map((lead) => lead.campaignId),
            ).toContain(takenBy);
          }
        }),
        { numRuns: 10 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});
