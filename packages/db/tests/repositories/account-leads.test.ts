import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LeadRepository } from "../../src/repositories/lead.repository.js";
import { OrganizationRepository } from "../../src/repositories/organization.repository.js";
import { pick, seedLead, seedOrganization, seedProduct, seedUser } from "../helpers/d1-fixtures.js";
import { readPlans } from "../helpers/query-plan.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();
const PROPERTY_TIMEOUT_MS = 60_000;

const NOW = new Date("2026-06-02T12:00:00.000Z");
const LIMIT = 3;

interface OrganizationSeed {
  creator: string | null;
  deletedAt?: Date;
  leads?: number;
  leadLimitReachedAt?: Date;
}

function leads(): LeadRepository {
  return new LeadRepository(d1.client);
}

function organizations(): OrganizationRepository {
  return new OrganizationRepository(d1.client);
}

async function seedAccountOrganization(
  id: string,
  { creator, leads: count = 0, ...data }: OrganizationSeed,
): Promise<void> {
  await seedOrganization(d1.client, id, data);
  await d1.client.$executeRaw`
    UPDATE "organization" SET "createdByUserId" = ${creator} WHERE "id" = ${id}
  `;
  await seedProduct(d1.client, id, id);

  for (let index = 0; index < count; index += 1) {
    await seedLead(d1.client, `${id}_${String(index)}`, { organizationId: id, productId: id });
  }
}

function findPerson(
  organizationId: string,
  personKey: string,
  { accountLimit = LIMIT, topScore = 75 }: { accountLimit?: number | null; topScore?: number } = {},
) {
  return leads().upsertForPerson({
    accountLimit,
    campaignId: organizationId,
    organizationId,
    personKey,
    productId: organizationId,
    topScore,
    topSignalId: null,
  });
}

async function markedIds(): Promise<string[]> {
  const rows = await d1.client.organization.findMany({
    where: { leadLimitReachedAt: { not: null } },
    orderBy: { id: "asc" },
  });

  return rows.map(({ id }) => id);
}

describe("the leads of an account on D1", () => {
  it("end at the limit over all its organizations, also a deleted one, and mark each of them", async () => {
    await seedAccountOrganization("a_gone", { creator: "ada", deletedAt: NOW, leads: 1 });
    await seedAccountOrganization("a_live", { creator: "ada", leads: 1 });
    await seedAccountOrganization("a_new", { creator: "ada" });
    await seedAccountOrganization("b", { creator: "ben", leads: LIMIT - 1 });

    await expect(leads().countOfAccount("a_new")).resolves.toBe(2);
    await expect(markedIds()).resolves.toEqual([]);

    await expect(findPerson("a_live", "last")).resolves.toMatchObject({ created: true });
    await expect(markedIds()).resolves.toEqual(["a_gone", "a_live", "a_new"]);
    await expect(findPerson("a_new", "refused")).resolves.toBeNull();

    await expect(findPerson("a_live", "last", { topScore: 90 })).resolves.toMatchObject({
      created: false,
      lead: { topScore: 90 },
    });
    await expect(leads().countOfAccount("a_live")).resolves.toBe(LIMIT);
    await expect(findPerson("b", "last")).resolves.toMatchObject({ created: true });
  });

  it("mark every organization again when an earlier mark was missed", async () => {
    await seedAccountOrganization("one", { creator: "ada", leads: LIMIT });
    await seedAccountOrganization("two", { creator: "ada" });

    await expect(findPerson("two", "refused")).resolves.toBeNull();
    await expect(markedIds()).resolves.toEqual(["one", "two"]);
  });

  it("are only the organization's own when nobody is known as its creator", async () => {
    await seedAccountOrganization("one", { creator: null, leads: LIMIT });
    await seedAccountOrganization("two", { creator: null });

    await expect(leads().countOfAccount("one")).resolves.toBe(LIMIT);
    await expect(findPerson("two", "first")).resolves.toMatchObject({ created: true });
    await expect(findPerson("one", "refused")).resolves.toBeNull();
    await expect(markedIds()).resolves.toEqual(["one"]);
  });

  it("have no end without a limit", async () => {
    await seedAccountOrganization("one", { creator: "ada", leads: LIMIT });

    await expect(findPerson("one", "next", { accountLimit: null })).resolves.toMatchObject({
      created: true,
    });
    await expect(markedIds()).resolves.toEqual([]);
  });

  it(
    "never pass the limit, however many inserts run at once, and mark the account exactly then",
    async () => {
      const finds = fc.array(
        fc.record({ organization: fc.nat({ max: 1 }), person: fc.nat({ max: 7 }) }),
        { maxLength: 16 },
      );

      await fc.assert(
        fc.asyncProperty(
          fc.nat({ max: 3 }),
          fc.integer({ min: 1, max: 6 }),
          finds,
          async (before, accountLimit, found) => {
            await d1.client.organization.deleteMany();
            await seedAccountOrganization("one", { creator: "ada", leads: before });
            await seedAccountOrganization("two", { creator: "ada" });
            const wanted = new Set(
              found.map(({ organization, person }) => `${String(organization)}:${String(person)}`),
            );

            const answers = await Promise.all(
              found.map(({ organization, person }) =>
                findPerson(pick(["one", "two"], organization), `person-${String(person)}`, {
                  accountLimit,
                }),
              ),
            );

            const total = Math.max(before, Math.min(before + wanted.size, accountLimit));
            const isFull = found.length > 0 && total >= accountLimit;
            const wasStored = answers.some((answer) => answer === null || answer.created);
            await expect(d1.client.lead.count()).resolves.toBe(total);
            await expect(markedIds()).resolves.toEqual(isFull && wasStored ? ["one", "two"] : []);
          },
        ),
        { numRuns: 40 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it("are counted from indexes", async () => {
    const plans = await readPlans(d1, () => leads().countOfAccount("one"));
    const steps = plans.flat().join("\n");

    expect(steps).toContain("organization_createdByUserId_idx (createdByUserId=?)");
    expect(steps).toMatch(/lead_organizationId_\w+_idx \(organizationId=\?\)/u);
    expect(steps).not.toContain("SCAN organization");
    expect(steps).not.toContain("SCAN counted");
  });
});

describe("OrganizationRepository.createForOwnerWithinLimit on D1", () => {
  it("marks an organization from the start once its account is at the limit, and no other", async () => {
    const open = async (id: string, creator: string) =>
      organizations().createForOwnerWithinLimit({ id, name: id, slug: id }, creator, {
        total: 20,
        unpaid: 20,
      });
    await seedUser(d1.client, "ada");
    await seedUser(d1.client, "ben");
    await seedAccountOrganization("gone", { creator: "ada", deletedAt: NOW, leads: LIMIT - 1 });
    await seedAccountOrganization("other", { creator: "ben", leads: LIMIT - 1 });

    await expect(open("before", "ada")).resolves.toMatchObject({ leadLimitReachedAt: null });
    await expect(findPerson("gone", "last")).resolves.toMatchObject({ created: true });

    await expect(open("after", "ada")).resolves.toMatchObject({
      leadLimitReachedAt: expect.any(Date),
    });
    await expect(open("elsewhere", "ben")).resolves.toMatchObject({ leadLimitReachedAt: null });
    await expect(markedIds()).resolves.toEqual(["after", "before", "gone"]);
  });
});

describe("OrganizationRepository.liftLeadLimit on D1", () => {
  it("lifts the longest stopped first, as many as asked and each only once", async () => {
    for (const [index, id] of ["third", "first", "second"].entries()) {
      const stoppedAt = new Date(NOW.getTime() + ((index + 2) % 3) * 1000);
      await seedAccountOrganization(id, { creator: id, leadLimitReachedAt: stoppedAt });
    }

    await seedAccountOrganization("searching", { creator: "ada" });
    const lift = { accountLimit: null, take: 2 };

    const lifted = await Promise.all([
      organizations().liftLeadLimit(lift),
      organizations().liftLeadLimit(lift),
    ]);

    const inOrder = lifted.toSorted((left, right) => right.length - left.length);
    expect(inOrder.map((ids) => ids.toSorted())).toEqual([["first", "second"], ["third"]]);
    await expect(markedIds()).resolves.toEqual([]);
  });

  it("leaves an account at the limit stopped, and frees one that has room again", async () => {
    const leadLimitReachedAt = NOW;
    await seedAccountOrganization("full", { creator: "ada", leadLimitReachedAt, leads: LIMIT });
    await seedAccountOrganization("empty", { creator: "ada", leadLimitReachedAt });
    await seedAccountOrganization("freed", { creator: "ben", leadLimitReachedAt, leads: 2 });

    await expect(organizations().liftLeadLimit({ accountLimit: LIMIT, take: 20 })).resolves.toEqual(
      ["freed"],
    );
    await expect(markedIds()).resolves.toEqual(["empty", "full"]);
  });
});
