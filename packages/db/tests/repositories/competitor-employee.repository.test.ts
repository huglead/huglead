import { beforeEach, describe, expect, it } from "vitest";
import {
  type CompetitorEmployeeData,
  CompetitorEmployeeRepository,
} from "../../src/repositories/competitor-employee.repository.js";
import { seedQuery } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

function employees(): CompetitorEmployeeRepository {
  return new CompetitorEmployeeRepository(d1.client);
}

function employee(
  name: string,
  data: Partial<CompetitorEmployeeData> = {},
): CompetitorEmployeeData {
  return {
    memberUrl: `https://linkedin.com/in/ACoAA${name}`,
    name,
    profileUrl: `https://linkedin.com/in/${name}`,
    role: "VP Sales",
    searchUrl: `https://linkedin.com/in/ACwAA${name}`,
    ...data,
  };
}

async function namesOf(queryId: string): Promise<string[]> {
  const rows = await d1.client.competitorEmployee.findMany({ where: { queryId } });
  return rows.map(({ name }) => name).toSorted();
}

beforeEach(async () => {
  await seedQuery(d1.client, "q_1");
  await seedQuery(d1.client, "q_2");
});

describe("CompetitorEmployeeRepository on D1", () => {
  it("replaces one search's list, and keeps who stays as the same row", async () => {
    await employees().replaceList("q_2", [employee("ada")]);
    await employees().replaceList("q_1", [employee("ada"), employee("bo")]);
    const where = {
      queryId_profileUrl: { profileUrl: employee("ada").profileUrl, queryId: "q_1" },
    };
    const before = await d1.client.competitorEmployee.findUniqueOrThrow({ where });

    const next = [employee("ada", { role: "CRO" }), employee("cy", { memberUrl: null })];
    await employees().replaceList("q_1", next);
    await employees().replaceList("q_1", next);

    await expect(namesOf("q_1")).resolves.toEqual(["ada", "cy"]);
    await expect(namesOf("q_2")).resolves.toEqual(["ada"]);
    await expect(d1.client.competitorEmployee.findUniqueOrThrow({ where })).resolves.toMatchObject({
      createdAt: before.createdAt,
      id: before.id,
      role: "CRO",
    });

    await employees().replaceList("q_1", []);
    await expect(namesOf("q_1")).resolves.toEqual([]);
    await expect(namesOf("q_2")).resolves.toEqual(["ada"]);
  });

  it("lists one search's people, and takes some off that list alone", async () => {
    await employees().replaceList("q_1", [employee("cy"), employee("ada"), employee("bo")]);
    await employees().replaceList("q_2", [employee("ada")]);

    await expect(employees().listByQuery("q_1")).resolves.toMatchObject([
      employee("ada"),
      employee("bo"),
      employee("cy"),
    ]);
    await employees().deleteFromList("q_1", []);
    await employees().deleteFromList("q_1", [
      employee("ada").profileUrl,
      employee("cy").profileUrl,
    ]);

    await expect(namesOf("q_1")).resolves.toEqual(["bo"]);
    await expect(namesOf("q_2")).resolves.toEqual(["ada"]);
  });

  it("finds and deletes a person in every list by any of their addresses", async () => {
    const { memberUrl, profileUrl, searchUrl } = employee("ada");
    const unknown = "https://linkedin.com/in/unknown";

    for (const address of [memberUrl ?? "", profileUrl, searchUrl]) {
      await employees().replaceList("q_1", [employee("ada"), employee("bo", { memberUrl: null })]);
      await employees().replaceList("q_2", [employee("ada")]);

      const stored = { memberUrl, name: "ada", profileUrl, searchUrl };
      const listed = await employees().listByAddresses([unknown, address]);
      expect(listed).toEqual([
        { ...stored, id: expect.any(String) },
        { ...stored, id: expect.any(String) },
      ]);
      await expect(employees().deleteByIds(listed.slice(1).map(({ id }) => id))).resolves.toBe(1);
      await expect(employees().listByAddresses([address])).resolves.toEqual(listed.slice(0, 1));
      await expect(employees().deleteByAddresses([unknown, address])).resolves.toBe(1);
      await expect(employees().listByAddresses([address])).resolves.toEqual([]);
      await expect(namesOf("q_1")).resolves.toEqual(["bo"]);
    }

    await expect(employees().deleteByAddresses([])).resolves.toBe(0);
    await expect(employees().deleteByIds([])).resolves.toBe(0);
  });

  it("deletes who was not refreshed since a moment, that moment excluded", async () => {
    const since = new Date("2026-06-02T00:00:00.000Z");
    await employees().replaceList("q_1", [employee("ada"), employee("bo")]);
    await d1.client.competitorEmployee.updateMany({
      where: { name: "ada" },
      data: { updatedAt: new Date(since.getTime() - 1) },
    });
    await d1.client.competitorEmployee.updateMany({
      where: { name: "bo" },
      data: { updatedAt: since },
    });

    await employees().deleteNotRefreshedSince(since);

    await expect(namesOf("q_1")).resolves.toEqual(["bo"]);
  });

  it("deletes the list with its search", async () => {
    await employees().replaceList("q_1", [employee("ada")]);
    await d1.client.signalQuery.delete({ where: { id: "q_1" } });

    await expect(d1.client.competitorEmployee.count()).resolves.toBe(0);
  });
});
