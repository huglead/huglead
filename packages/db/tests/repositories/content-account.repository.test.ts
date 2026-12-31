import { beforeEach, describe, expect, it } from "vitest";
import {
  type ContentAccount,
  ContentAccountRepository,
  type ContentClaim,
} from "../../src/repositories/content-account.repository.js";
import { seedMember, seedOrganization, seedUser } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-12-28T12:00:00.000Z");
const ORG = "o_1";
const LINKEDIN = { network: "linkedin", organizationId: ORG } as const;

function minutesAfter(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * 60_000);
}

function repository(): ContentAccountRepository {
  return new ContentAccountRepository(d1.client);
}

function claimOf(attemptId: string, change: Partial<ContentClaim> = {}): ContentClaim {
  return { at: NOW, attemptedSince: minutesAfter(-60), attemptId, listedSince: NOW, ...change };
}

async function attempt(
  id: string,
  data: Partial<Parameters<ContentAccountRepository["createAttempt"]>[0]> = {},
): Promise<string> {
  await repository().createAttempt({
    ...LINKEDIN,
    attemptedAt: minutesAfter(-5),
    id,
    knownAccountIds: ["known"],
    linkToken: `token_${id}`,
    state: `state_${id}`,
    userId: "u_1",
    ...data,
  });

  return id;
}

async function connect(id: string, adaptlyAccountId = `a_${id}`): Promise<boolean> {
  const account = { adaptlyAccountId, isCompanyPage: null, name: adaptlyAccountId };
  return repository().connect(account, claimOf(id));
}

async function connected(id: string, data?: Parameters<typeof attempt>[1]): Promise<string> {
  await attempt(id, data);
  await expect(connect(id)).resolves.toBe(true);
  return id;
}

async function read(id: string): Promise<ContentAccount | null> {
  return repository().findByState(`state_${id}`);
}

async function knownTo(...ids: string[]): Promise<Array<string[] | undefined>> {
  const accounts = await Promise.all(ids.map(read));
  return accounts.map((account) => account?.knownAccountIds);
}

async function claimedIds(place: Partial<typeof LINKEDIN> = {}): Promise<string[]> {
  const rows = await repository().listClaimed({ ...place, after: "", limit: 10 });
  return rows.map(({ id }) => id);
}

beforeEach(async () => {
  await Promise.all([seedOrganization(d1.client, ORG), seedOrganization(d1.client, "o_2")]);
  await Promise.all([seedUser(d1.client, "u_1"), seedUser(d1.client, "u_2")]);
  await seedMember(d1.client, ORG, "u_1");
  await seedMember(d1.client, ORG, "u_2");
  await seedMember(d1.client, "o_2", "u_2");
});

describe("ContentAccountRepository on D1", () => {
  it("connects an open attempt once, and finds it by every key", async () => {
    await attempt("t_1");

    await expect(connect("t_1")).resolves.toBe(true);
    await expect(connect("t_1", "a_other")).resolves.toBe(false);

    const account = {
      ...LINKEDIN,
      adaptlyAccountId: "a_t_1",
      confirmedAt: NOW,
      connectedAt: NOW,
      id: "t_1",
      knownAccountIds: [],
      status: "active",
    };
    await expect(read("t_1")).resolves.toMatchObject(account);
    await expect(repository().findByAdaptlyAccountId("a_t_1")).resolves.toMatchObject(account);
    await expect(repository().findConnected(LINKEDIN)).resolves.toMatchObject(account);
    await expect(repository().findConnectedById("t_1")).resolves.toMatchObject(account);
    await expect(repository().listConnected(ORG)).resolves.toMatchObject([account]);
    await expect(repository().listConnected("o_2")).resolves.toEqual([]);
    await expect(
      repository().findOfOrganization({ id: "t_1", organizationId: "o_2" }),
    ).resolves.toBeNull();
    await expect(repository().findConnectedById("t_2")).resolves.toBeNull();
  });

  it("takes one answer for an attempt, however often it comes, also at once", async () => {
    await attempt("t_1");
    await attempt("t_2");

    const taken = await Promise.all(
      ["a_1", "a_2", "a_1"].map(async (account) => repository().takeAnswer("t_1", account)),
    );

    const kept = (await read("t_1"))?.returnedAccountId;
    expect(taken).toEqual(["a_1", "a_2", "a_1"].map((account) => account === kept));
    await expect(read("t_2")).resolves.toMatchObject({ returnedAccountId: null });
  });

  it.each([
    { mayTryAgain: false, removedAt: null },
    { mayTryAgain: true, removedAt: NOW },
  ])("uses a refused attempt up, may try again: $mayTryAgain", async ({ removedAt, ...input }) => {
    await attempt("t_1");

    await expect(repository().refuse(claimOf("t_1"), input)).resolves.toBe(true);
    await expect(repository().refuse(claimOf("t_1"), { mayTryAgain: true })).resolves.toBe(false);

    await expect(read("t_1")).resolves.toMatchObject({ confirmedAt: NOW, removedAt });
    await expect(connect("t_1")).resolves.toBe(false);
  });

  it.each([
    { name: "is an hour old", data: { attemptedAt: minutesAfter(-60) } },
    { name: "belongs to a person who isn't a member", data: { organizationId: "o_2" } },
  ])("doesn't connect an attempt that $name", async ({ data }) => {
    await attempt("t_1", data);

    await expect(connect("t_1")).resolves.toBe(false);
  });

  it("doesn't connect an attempt of a deleted organization", async () => {
    await attempt("t_1");
    await d1.client.organization.update({ where: { id: ORG }, data: { deletedAt: NOW } });

    await expect(connect("t_1")).resolves.toBe(false);
  });

  it("connects an account to one row and a network to one account, also at once", async () => {
    await attempt("t_1");
    await attempt("t_2", { userId: "u_2" });
    await attempt("t_3", { organizationId: "o_2", userId: "u_2" });

    const answers = await Promise.all([
      connect("t_1", "a_1"),
      connect("t_2", "a_2"),
      connect("t_3", "a_1"),
    ]);

    expect(answers.slice(0, 2).filter(Boolean)).toHaveLength(1);
    const rows = await d1.client.contentAccount.findMany({
      where: { adaptlyAccountId: { not: null } },
    });
    const places = rows.map(
      ({ network, organizationId }) => `${network} ${String(organizationId)}`,
    );
    expect(new Set(places).size).toBe(places.length);
  });

  it("doesn't connect from a list that is older than the last deletion on the network", async () => {
    await attempt("t_left");
    await repository().reserveLeftBehind("a_left", claimOf("t_left"));
    await repository().forget({ adaptlyAccountId: "a_left", id: "t_left" });
    await attempt("t_1");
    await attempt("t_2", { network: "x" });
    const account = { adaptlyAccountId: "a_1", isCompanyPage: null, name: null };
    const old = { listedSince: new Date(0) };

    await expect(repository().connect(account, claimOf("t_1", old))).resolves.toBe(false);
    await expect(
      repository().connect({ ...account, adaptlyAccountId: "a_2" }, claimOf("t_2", old)),
    ).resolves.toBe(true);
    await expect(
      repository().connect(account, claimOf("t_1", { listedSince: new Date(Date.now() + 1) })),
    ).resolves.toBe(true);
  });

  it("makes room and signs in again only for an attempt that is open", async () => {
    await connected("t_1");
    const used = claimOf("t_1");
    const facts = { isCompanyPage: true, name: "New name", userId: "u_2" };

    await repository().makeRoom("t_1", used);
    await expect(repository().signInAgain("t_1", facts, used)).resolves.toBe(false);
    await expect(read("t_1")).resolves.toMatchObject({ connectedAt: NOW, name: "a_t_1" });

    await attempt("t_2");
    await expect(repository().signInAgain("t_1", facts, claimOf("t_2"))).resolves.toBe(true);
    await expect(read("t_1")).resolves.toMatchObject(facts);
    await expect(read("t_2")).resolves.toMatchObject({ confirmedAt: NOW, connectedAt: null });

    await attempt("t_3");
    await repository().makeRoom("t_1", claimOf("t_3"));
    await expect(read("t_1")).resolves.toMatchObject({ connectedAt: null, removedAt: NOW });
    await expect(repository().signInAgain("t_1", facts, claimOf("t_3"))).resolves.toBe(false);
  });

  it("takes an account away for good, and uses the attempt up", async () => {
    await connected("t_1");
    await attempt("t_2", { organizationId: "o_2", userId: "u_2" });
    const contested = { adaptlyAccountId: "a_t_1", id: "t_1" };

    await expect(
      repository().takeAway({ ...contested, adaptlyAccountId: "a_other" }, claimOf("t_2")),
    ).resolves.toBe(false);
    await expect(repository().takeAway(contested, claimOf("t_2"))).resolves.toBe(true);

    await expect(repository().findConnected(LINKEDIN)).resolves.toBeNull();
    await expect(repository().restore({ id: "t_1", organizationId: ORG }, NOW)).resolves.toBe(
      false,
    );
    await expect(claimedIds()).resolves.toEqual(["t_1"]);
    await expect(repository().takeAway(contested, claimOf("t_2"))).resolves.toBe(false);
  });

  it("disconnects, restores and claims for deletion in the organization alone", async () => {
    await connected("t_1");
    const theirs = { id: "t_1", organizationId: "o_2" };
    const ours = { id: "t_1", organizationId: ORG };

    await repository().disconnect(theirs, NOW);
    await expect(repository().listConnected(ORG)).resolves.toHaveLength(1);
    await repository().disconnect(ours, NOW);
    await expect(repository().restore(theirs, NOW)).resolves.toBe(false);
    await expect(repository().restore(ours, NOW)).resolves.toBe(true);
    await expect(repository().restore(ours, NOW)).resolves.toBe(false);
    await repository().disconnect(ours, NOW);

    await repository().claimRemoved({ at: NOW, removedUntil: minutesAfter(-1) });
    await repository().claimRemoved({ at: NOW, organizationId: "o_2", removedUntil: NOW });
    await expect(claimedIds()).resolves.toEqual([]);

    await repository().claimRemoved({ ...LINKEDIN, at: NOW, removedUntil: NOW });
    await expect(claimedIds(LINKEDIN)).resolves.toEqual(["t_1"]);
    await expect(claimedIds({ organizationId: "o_1", network: "linkedin" })).resolves.toHaveLength(
      1,
    );
    await expect(repository().restore(ours, NOW)).resolves.toBe(false);
  });

  it("doesn't restore an account when its network is taken or its person left", async () => {
    await connected("t_1");
    const account = { id: "t_1", organizationId: ORG };
    await repository().disconnect(account, NOW);
    await connected("t_2", { userId: "u_2" });
    await expect(repository().restore(account, NOW)).resolves.toBe(false);

    await repository().disconnect({ id: "t_2", organizationId: ORG }, NOW);
    await d1.client.organizationMember.deleteMany({ where: { userId: "u_1" } });
    await expect(repository().restore(account, NOW)).resolves.toBe(false);
  });

  it("releases one person's accounts, or all of an organization", async () => {
    await connected("t_1");
    await connected("t_2", { network: "x", userId: "u_2" });
    await connected("t_3", { organizationId: "o_2", userId: "u_2" });

    await repository().release({ organizationId: ORG, userId: "u_2" }, NOW);
    const left = await repository().listAllConnected({ after: "", limit: 10 });
    expect(left.map(({ id }) => id)).toEqual(["t_1", "t_3"]);

    await repository().release({ organizationId: ORG }, NOW);
    await expect(repository().listAllConnected({ after: "", limit: 10 })).resolves.toMatchObject([
      { id: "t_3" },
    ]);
  });

  it("releases accounts whose person, organization or both are gone", async () => {
    await connected("t_1");
    await connected("t_2", { network: "x", userId: "u_2" });
    await connected("t_3", { organizationId: "o_2", userId: "u_2" });
    await d1.client.user.delete({ where: { id: "u_1" } });
    await d1.client.organization.update({ where: { id: "o_2" }, data: { deletedAt: NOW } });

    await repository().releaseWithoutMember(NOW);

    await expect(repository().listAllConnected({ after: "", limit: 10 })).resolves.toMatchObject([
      { id: "t_2" },
    ]);
  });

  it("saves what was read only while the row is older than the reading", async () => {
    await connected("t_1");
    const facts = { isCompanyPage: true, name: "New name", status: "signed_out" } as const;

    await repository().saveFacts("t_1", facts, NOW);
    await repository().forgetGone("t_1", NOW);
    await expect(read("t_1")).resolves.toMatchObject({ connectedAt: NOW, status: "active" });

    await repository().saveFacts("t_1", facts, minutesAfter(1));
    await expect(read("t_1")).resolves.toMatchObject(facts);

    const readSince = new Date(Date.now() + 60_000);
    await repository().forgetGone("t_1", readSince);
    await expect(read("t_1")).resolves.toMatchObject({
      adaptlyAccountId: null,
      connectedAt: null,
      name: null,
      removedAt: readSince,
    });
  });

  it.each([true, false, null])("says what kind of account it is: %s", async (isCompanyPage) => {
    await attempt("t_1");
    const account = { adaptlyAccountId: "a_1", isCompanyPage, name: null };

    await expect(repository().connect(account, claimOf("t_1"))).resolves.toBe(true);
    await expect(repository().findConnected(LINKEDIN)).resolves.toMatchObject({ isCompanyPage });
  });

  it("forgets the accounts it knew once an attempt has its answer", async () => {
    await connected("t_connected");
    await attempt("t_refused");
    await repository().refuse(claimOf("t_refused"), { mayTryAgain: true });
    await attempt("t_left", { network: "x" });
    await repository().reserveLeftBehind("a_left", claimOf("t_left"));
    await attempt("t_open");

    await expect(knownTo("t_connected", "t_refused", "t_left", "t_open")).resolves.toEqual([
      [],
      [],
      [],
      ["known"],
    ]);
  });

  it("forgets the accounts an old attempt knew, whatever came of it", async () => {
    await attempt("t_over", { attemptedAt: minutesAfter(-30) });
    await attempt("t_open");
    await connected("t_kept", { attemptedAt: minutesAfter(-30), network: "x" });
    const updatedAt = (await read("t_kept"))?.updatedAt;
    const knownAccountIds = ["known"];
    await d1.client.contentAccount.updateMany({
      where: { id: "t_kept" },
      data: { knownAccountIds, updatedAt },
    });

    await repository().forgetKnown(minutesAfter(-10));

    await expect(knownTo("t_over", "t_open", "t_kept")).resolves.toEqual([[], ["known"], []]);
    await expect(read("t_kept")).resolves.toMatchObject({ connectedAt: NOW, updatedAt });
  });

  it("deletes old rows that hold no account", async () => {
    await attempt("t_old", { attemptedAt: minutesAfter(-30) });
    await attempt("t_new");
    await connected("t_kept", { attemptedAt: minutesAfter(-30) });
    await attempt("t_removed", { attemptedAt: minutesAfter(-30), network: "x" });
    await repository().reserveLeftBehind("a_left", claimOf("t_removed"));

    await repository().deleteWithoutAccount(minutesAfter(-10));

    const rows = await d1.client.contentAccount.findMany({ orderBy: { id: "asc" } });
    expect(rows.map(({ id }) => id)).toEqual(["t_kept", "t_new", "t_removed"]);
  });
});
