import { beforeEach, describe, expect, it } from "vitest";
import { type Domain, DomainRepository } from "../../src/repositories/domain.repository.js";
import { seedOrganization, seedUser } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2027-01-02T12:00:00.000Z");
const PLACE = { name: "getacme.com", organizationId: "o_1", userId: "u_1" };

function repository(): DomainRepository {
  return new DomainRepository(d1.client);
}

function minutesAfter(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * 60_000);
}

async function take(change: Partial<typeof PLACE> = {}, at = NOW): Promise<string> {
  const id = await repository().takePlace({ ...PLACE, ...change }, at);

  if (id === null) {
    throw new Error("The place is taken");
  }

  return id;
}

async function read(id: string): Promise<Domain | null> {
  return d1.client.domain.findUnique({ where: { id } });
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

describe("DomainRepository on D1", () => {
  it("gives a place once per organization, buyer and name, and again after a failed domain", async () => {
    const id = await take();

    await expect(read(id)).resolves.toMatchObject({
      ...PLACE,
      createdAt: NOW,
      inboxkitId: null,
      orderedAt: null,
      status: "ordering",
    });

    const others = { name: "trybolt.com", organizationId: "o_2", userId: "u_2" };

    for (const change of [
      { ...others, organizationId: "o_1" },
      { ...others, userId: "u_1" },
      { ...others, name: PLACE.name },
      { ...others, organizationId: "o_deleted" },
    ]) {
      await expect(repository().takePlace(change, NOW)).resolves.toBeNull();
    }

    await expect(repository().hasPlace("u_1")).resolves.toBe(false);
    await expect(
      repository().moveOn({ id, status: "ordering" }, { status: "failed" }),
    ).resolves.toBe(true);
    await expect(repository().hasPlace("u_1")).resolves.toBe(true);

    const second = await take({ name: "useacme.com" }, minutesAfter(1));
    const listed = await repository().listOfOrganization("o_1");
    expect(listed.map((domain) => domain.id)).toEqual([second, id]);
  });

  it("gives one place to presses at the same time", async () => {
    const taken = await Promise.all(
      ["a.com", "b.com", "c.com"].map(async (name) =>
        repository().takePlace({ ...PLACE, name }, NOW),
      ),
    );

    expect(taken.filter((id) => id !== null)).toHaveLength(1);
  });

  it("lets an order be claimed once, and drops one that was refused or never claimed", async () => {
    const id = await take();

    await expect(repository().claimOrder(id, NOW)).resolves.toBe(true);
    await expect(repository().claimOrder(id, NOW)).resolves.toBe(false);

    await repository().dropUnclaimed(minutesAfter(60));
    await expect(read(id)).resolves.toMatchObject({ orderedAt: NOW });

    await repository().dropRefused(id);
    await expect(read(id)).resolves.toBeNull();

    const unclaimed = await take();
    await repository().dropUnclaimed(NOW);
    await expect(read(unclaimed)).resolves.not.toBeNull();
    await repository().dropUnclaimed(minutesAfter(1));
    await expect(read(unclaimed)).resolves.toBeNull();
    await expect(repository().claimOrder(unclaimed, NOW)).resolves.toBe(false);
  });

  it("keeps a refused order that the vendor turned out to have", async () => {
    const id = await take();
    await repository().moveOn({ id, status: "ordering" }, { inboxkitId: "d_1", status: "active" });

    await repository().dropRefused(id);

    await expect(repository().findByInboxkitId("d_1")).resolves.toMatchObject({ id });
  });

  it("lists the orders that are still open, page by page", async () => {
    const open = await take();
    const registering = await take({ name: "b.com", organizationId: "o_2", userId: "u_2" });
    await repository().claimOrder(open, NOW);
    await repository().claimOrder(registering, NOW);
    await repository().moveOn(
      { id: registering, status: "ordering" },
      { inboxkitId: "d_2", status: "registering" },
    );

    const page = { after: "", limit: 1, orderedBefore: minutesAfter(1) };
    const ids = [open, registering].toSorted();
    const [first] = await repository().listOrders(page);
    const [second] = await repository().listOrders({ ...page, after: ids[0] ?? "" });

    expect([first?.id, second?.id]).toEqual(ids);
    await expect(repository().listOrders({ ...page, orderedBefore: NOW })).resolves.toEqual([]);

    await repository().moveOn({ id: open, status: "ordering" }, { status: "stuck" });
    await repository().moveOn({ id: registering, status: "registering" }, { status: "active" });
    await expect(repository().listOrders(page)).resolves.toEqual([]);
    await expect(repository().listStuck()).resolves.toMatchObject([{ id: open }]);
  });

  it("moves a domain on only from the status that was seen", async () => {
    const id = await take();
    const seen = { id, status: "ordering" } as const;

    await expect(repository().moveOn(seen, { status: "stuck" })).resolves.toBe(true);
    await expect(repository().moveOn(seen, { status: "active" })).resolves.toBe(false);
    await expect(read(id)).resolves.toMatchObject({ status: "stuck" });
  });
});
