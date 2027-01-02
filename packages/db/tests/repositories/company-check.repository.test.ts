import { beforeEach, describe, expect, it } from "vitest";
import {
  type CompanyCheck,
  CompanyCheckRepository,
} from "../../src/repositories/company-check.repository.js";
import { seedOrganization, seedUser } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2027-01-02T12:00:00.000Z");
const LATER = new Date("2027-01-02T13:00:00.000Z");
const CHECK = { organizationId: "o_1", userId: "u_1", website: "https://acme.com/" };

function repository(): CompanyCheckRepository {
  return new CompanyCheckRepository(d1.client);
}

function idsOf(checks: readonly CompanyCheck[]): string[] {
  return checks.map(({ organizationId }) => organizationId);
}

beforeEach(async () => {
  await Promise.all([
    seedOrganization(d1.client, "o_1"),
    seedOrganization(d1.client, "o_2"),
    seedOrganization(d1.client, "o_deleted", { deletedAt: NOW }),
    seedUser(d1.client, "u_1"),
    seedUser(d1.client, "u_2"),
  ]);
});

describe("CompanyCheckRepository on D1", () => {
  it("keeps one check per organization, and starts again only for another website", async () => {
    const first = { ...CHECK, requestedAt: NOW };
    const second = { ...CHECK, requestedAt: LATER, userId: "u_2" };
    await expect(repository().request(first)).resolves.toBe(true);
    await expect(repository().request(second)).resolves.toBe(false);

    await expect(repository().findByOrganizationId("o_1")).resolves.toMatchObject(first);
    await expect(repository().mark(first, "supportToldAt", NOW)).resolves.toBe(true);
    await expect(repository().mark(first, "passedAt", NOW)).resolves.toBe(true);
    await expect(repository().mark(first, "passedAt", LATER)).resolves.toBe(false);

    const other = { ...second, website: "https://bolt.com/" };
    await expect(repository().request(other)).resolves.toBe(true);

    await expect(repository().findByOrganizationId("o_1")).resolves.toEqual({
      organizationId: "o_1",
      passedAt: null,
      personToldAt: null,
      requestedAt: LATER,
      supportToldAt: null,
      userId: "u_2",
      website: "https://bolt.com/",
    });
    await expect(repository().mark(first, "passedAt", LATER)).resolves.toBe(false);
  });

  it("lists the checks a person has to answer, and those somebody has to hear about", async () => {
    await repository().request({ ...CHECK, organizationId: "o_2", requestedAt: LATER });
    await repository().request({ ...CHECK, requestedAt: NOW });
    await repository().request({ ...CHECK, organizationId: "o_deleted", requestedAt: NOW });
    const check = { organizationId: "o_1", requestedAt: NOW };

    expect(idsOf(await repository().listWaiting())).toEqual(["o_1", "o_2"]);
    expect(idsOf(await repository().listUntold())).toEqual(["o_1", "o_2"]);

    await repository().mark(check, "supportToldAt", NOW);
    expect(idsOf(await repository().listUntold())).toEqual(["o_2"]);

    await repository().mark(check, "passedAt", NOW);
    expect(idsOf(await repository().listWaiting())).toEqual(["o_2"]);
    expect(idsOf(await repository().listUntold())).toEqual(["o_1", "o_2"]);

    await repository().mark(check, "personToldAt", NOW);
    expect(idsOf(await repository().listUntold())).toEqual(["o_2"]);
  });
});
