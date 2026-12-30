import { beforeEach, describe, expect, it } from "vitest";
import {
  type RemovedAccountFilter,
  type SendingAccount,
  type SendingAccountFacts,
  SendingAccountRepository,
  type SendingAccountScope,
  type SendingAttempt,
} from "../../src/repositories/sending-account.repository.js";
import {
  seedLead,
  seedMember,
  seedOrganization,
  seedProduct,
  seedUser,
} from "../helpers/d1-fixtures.js";
import { quietly } from "../helpers/quietly.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-12-28T12:00:00.000Z");
const HOUR_AGO = minutesAfter(-60);

const FACTS: SendingAccountFacts = {
  name: "Ada Lovelace",
  provider: "linkedin",
  providerUserId: "ACoA1",
  status: "running",
};

function minutesAfter(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * 60_000);
}

function accounts(): SendingAccountRepository {
  return new SendingAccountRepository(d1.client);
}

async function attempt(state: string, data: Partial<SendingAttempt> = {}): Promise<SendingAccount> {
  return accounts().createAttempt({
    attemptedAt: NOW,
    kind: "linkedin",
    organizationId: "o_1",
    state,
    userId: "u_1",
    ...data,
  });
}

async function prove(id: string, unipileAccountId: string): Promise<void> {
  await accounts().recordAccount(id, { addedAt: NOW, unipileAccountId });
  await accounts().confirm(id, { confirmedAt: NOW, returnedAccountId: unipileAccountId });
}

async function connect(id: string): Promise<boolean> {
  return accounts().connect(id, { attemptedSince: HOUR_AGO, connectedAt: NOW });
}

async function connected(state: string, data: Partial<SendingAttempt> = {}) {
  const row = await attempt(state, data);
  await prove(row.id, `acc_${state}`);
  await connect(row.id);
  return row;
}

function sorted(...rows: readonly SendingAccount[]): string[] {
  return rows.map(({ id }) => id).toSorted();
}

async function connectedIds(): Promise<string[]> {
  const rows = await d1.client.sendingAccount.findMany({ where: { connectedAt: { not: null } } });
  return sorted(...rows);
}

async function removedIds(filter: RemovedAccountFilter = {}): Promise<string[]> {
  return sorted(...(await accounts().listRemoved({ ...filter, after: "", limit: 10 })));
}

beforeEach(async () => {
  await seedOrganization(d1.client, "o_1");
  await seedUser(d1.client, "u_1");
  await seedUser(d1.client, "u_2");
  await seedMember(d1.client, "o_1", "u_1");
  await seedMember(d1.client, "o_1", "u_2");
});

describe("SendingAccountRepository on D1", () => {
  it("connects an attempt only when both proofs name the same account", async () => {
    const { id } = await attempt("s_1");

    await expect(connect(id)).resolves.toBe(false);

    await accounts().recordAccount(id, { addedAt: NOW, unipileAccountId: "acc_1" });
    await expect(connect(id)).resolves.toBe(false);

    await accounts().confirm(id, { confirmedAt: NOW, returnedAccountId: "acc_other" });
    await expect(connect(id)).resolves.toBe(false);

    await accounts().confirm(id, { confirmedAt: NOW, returnedAccountId: "acc_1" });
    await expect(connect(id)).resolves.toBe(true);
    await expect(connect(id)).resolves.toBe(false);
    await expect(accounts().findById(id)).resolves.toMatchObject({ connectedAt: NOW });
  });

  it("doesn't connect an attempt that is over", async () => {
    const { id } = await attempt("s_1", { attemptedAt: HOUR_AGO });
    await prove(id, "acc_1");

    await expect(connect(id)).resolves.toBe(false);
  });

  it("connects only the newest attempt of a member, organization and kind", async () => {
    const older = await attempt("s_older", { attemptedAt: minutesAfter(-2) });
    const newest = await attempt("s_newest", { attemptedAt: minutesAfter(-1) });
    await attempt("s_mailbox", { kind: "email" });
    await attempt("s_other", { userId: "u_2" });
    await prove(older.id, "acc_older");
    await prove(newest.id, "acc_newest");

    await expect(connect(older.id)).resolves.toBe(false);
    await expect(connect(newest.id)).resolves.toBe(true);
  });

  it("connects an attempt after another account of its login was turned away", async () => {
    const { id } = await attempt("s_1");
    await prove(id, "acc_1");
    await accounts().keepUnwanted({
      kind: "linkedin",
      organizationId: "o_1",
      removedAt: minutesAfter(1),
      state: "s_2",
      unipileAccountId: "acc_2",
      userId: "u_1",
    });

    await expect(connect(id)).resolves.toBe(true);
  });

  it("picks one of two attempts made in the same millisecond", async () => {
    const rows = [await attempt("s_1"), await attempt("s_2")];
    await prove(rows[0]?.id ?? "", "acc_1");
    await prove(rows[1]?.id ?? "", "acc_2");

    const outcomes = [await connect(rows[0]?.id ?? ""), await connect(rows[1]?.id ?? "")];

    expect(outcomes.toSorted()).toEqual([false, true]);
  });

  it("keeps one connected account per member, organization and kind", async () => {
    await connected("s_1", { attemptedAt: minutesAfter(-2) });
    const second = await attempt("s_2");
    await prove(second.id, "acc_2");

    await expect(connect(second.id)).resolves.toBe(false);
    await expect(
      quietly(() =>
        d1.client.sendingAccount.update({ where: { id: second.id }, data: { connectedAt: NOW } }),
      ),
    ).rejects.toThrow(/unique/i);
  });

  it("doesn't connect an account for someone who left the organization", async () => {
    const { id } = await attempt("s_1");
    await prove(id, "acc_1");
    await d1.client.organizationMember.deleteMany({ where: { userId: "u_1" } });

    await expect(connect(id)).resolves.toBe(false);
  });

  it("records one account for an attempt, and each account once", async () => {
    const first = await attempt("s_1");
    const second = await attempt("s_2");
    const record = async (id: string, unipileAccountId: string) =>
      accounts().recordAccount(id, { addedAt: NOW, unipileAccountId });

    await expect(record(first.id, "acc_1")).resolves.toBe(true);
    await expect(record(first.id, "acc_1")).resolves.toBe(false);
    await expect(record(first.id, "acc_2")).resolves.toBe(false);
    await expect(record(second.id, "acc_1")).resolves.toBe(false);
    await expect(accounts().findByUnipileAccountId("acc_1")).resolves.toMatchObject({
      id: first.id,
      addedAt: NOW,
    });
    await expect(accounts().findByUnipileAccountId("acc_2")).resolves.toBeNull();
  });

  it("lists a member's connected accounts and open attempts, newest first", async () => {
    const mailbox = await connected("s_mailbox", {
      attemptedAt: minutesAfter(-90),
      kind: "email",
    });
    await d1.client.sendingAccount.update({
      where: { id: mailbox.id },
      data: { connectedAt: minutesAfter(-89) },
    });
    await attempt("s_over", { attemptedAt: minutesAfter(-61) });
    const open = await attempt("s_open", { attemptedAt: minutesAfter(-1) });
    await attempt("s_other", { userId: "u_2" });

    const listed = await accounts().listForMember({
      attemptedSince: HOUR_AGO,
      organizationId: "o_1",
      userId: "u_1",
    });

    expect(listed.map(({ id }) => id)).toEqual([open.id, mailbox.id]);
  });

  it("finds the one account a member sends with, and nobody else's", async () => {
    const LOGIN = { kind: "linkedin", organizationId: "o_1", userId: "u_1" } as const;
    await attempt("still_open", { attemptedAt: minutesAfter(-1) });
    await connected("a_colleague", { userId: "u_2" });
    await connected("a_mailbox", { kind: "email" });
    await expect(accounts().findConnected(LOGIN)).resolves.toBeNull();

    const own = await connected("own");
    await expect(accounts().findConnected(LOGIN)).resolves.toMatchObject({
      id: own.id,
      unipileAccountId: "acc_own",
    });

    await accounts().release(LOGIN, NOW);
    await expect(accounts().findConnected(LOGIN)).resolves.toBeNull();
  });

  it("lists the accounts that are connected, of one member or of all", async () => {
    await attempt("still_open", { attemptedAt: minutesAfter(-1) });
    const mailbox = await connected("a_mailbox", { kind: "email" });
    const own = await connected("b_own");
    const colleague = await connected("c_colleague", { userId: "u_2" });
    const idsIn = async (scope: SendingAccountScope) =>
      (await accounts().listConnected(scope)).map(({ id }) => id).toSorted();

    await expect(idsIn({ organizationId: "o_1", userId: "u_1" })).resolves.toEqual(
      [mailbox.id, own.id].toSorted(),
    );
    await expect(idsIn({ organizationId: "o_1" })).resolves.toEqual(
      [mailbox.id, own.id, colleague.id].toSorted(),
    );
  });

  it("remembers that a mailbox keeps what it sends", async () => {
    const mailbox = await connected("a_mailbox", { kind: "email" });
    const other = await connected("a_colleague", { kind: "email", userId: "u_2" });
    expect(mailbox.keepsSentMail).toBe(false);
    await accounts().markKeepsSentMail(mailbox.id);

    await expect(accounts().findById(mailbox.id)).resolves.toMatchObject({ keepsSentMail: true });
    await expect(accounts().findById(other.id)).resolves.toMatchObject({ keepsSentMail: false });
  });

  it("starts a reconnect only for a connected account and asks for a new confirmation", async () => {
    const { id } = await connected("s_1");
    const open = await attempt("s_open", { kind: "email" });
    const again = { attemptedAt: minutesAfter(5), state: "s_again" };

    await expect(accounts().startReconnect(id, again)).resolves.toBe(true);
    await expect(accounts().findByState("s_1")).resolves.toBeNull();
    await expect(accounts().findByState("s_again")).resolves.toMatchObject({
      id,
      attemptedAt: minutesAfter(5),
      confirmedAt: null,
      connectedAt: NOW,
      unipileAccountId: "acc_s_1",
    });
    await expect(accounts().startReconnect(open.id, { ...again, state: "s_more" })).resolves.toBe(
      false,
    );
  });

  it("keeps what the look that started last said", async () => {
    const { id } = await connected("s_1");
    const look = async (startedAt: Date, facts: Partial<SendingAccountFacts>) =>
      accounts().saveCheck(id, {
        facts: { ...FACTS, ...facts },
        startedAt,
        unipileAccountId: "acc_s_1",
      });

    await expect(look(minutesAfter(2), { status: "disconnected" })).resolves.toBe(true);
    await expect(look(minutesAfter(1), { status: "running" })).resolves.toBe(false);
    await expect(accounts().findById(id)).resolves.toMatchObject({
      ...FACTS,
      checkedAt: minutesAfter(2),
      status: "disconnected",
    });
    await expect(look(minutesAfter(3), { status: "running" })).resolves.toBe(true);
    await expect(accounts().findById(id)).resolves.toMatchObject({ status: "running" });
  });

  it("empties the row of an account Unipile no longer has, and keeps its state", async () => {
    const { id } = await connected("s_1");
    const other = await connected("s_2", { userId: "u_2" });
    await accounts().saveCheck(id, {
      facts: FACTS,
      startedAt: NOW,
      unipileAccountId: "acc_s_1",
    });

    await accounts().forgetAccount("acc_s_1", NOW);

    await expect(accounts().findByState("s_1")).resolves.toMatchObject({
      confirmedAt: null,
      connectedAt: null,
      name: null,
      provider: null,
      providerUserId: null,
      removedAt: NOW,
      returnedAccountId: null,
      unipileAccountId: null,
    });
    await expect(accounts().findById(other.id)).resolves.toMatchObject({ connectedAt: NOW });
  });

  it("releases what a scope covers, and nothing next to it", async () => {
    await seedOrganization(d1.client, "o_2");
    await seedMember(d1.client, "o_2", "u_1");
    const linkedin = await connected("s_linkedin");
    const email = await connected("s_email", { kind: "email" });
    const teammate = await connected("s_teammate", { userId: "u_2" });
    const elsewhere = await connected("s_elsewhere", { organizationId: "o_2" });
    const member = { organizationId: "o_1", userId: "u_1" };

    await accounts().release({ ...member, kind: "linkedin" }, NOW);
    await expect(connectedIds()).resolves.toEqual(sorted(email, teammate, elsewhere));
    await accounts().release(member, minutesAfter(1));
    await expect(connectedIds()).resolves.toEqual(sorted(teammate, elsewhere));
    await accounts().release({ organizationId: "o_1" }, minutesAfter(2));
    await expect(connectedIds()).resolves.toEqual(sorted(elsewhere));

    await expect(accounts().findById(linkedin.id)).resolves.toMatchObject({
      connectedAt: null,
      removedAt: NOW,
      unipileAccountId: "acc_s_linkedin",
    });
  });

  it("never connects or lists a released attempt again", async () => {
    const { id } = await attempt("s_1");
    await prove(id, "acc_1");

    await accounts().releaseAttempts(
      { kind: "linkedin", organizationId: "o_1", userId: "u_1" },
      NOW,
    );

    await expect(connect(id)).resolves.toBe(false);
    await expect(
      accounts().listForMember({
        attemptedSince: HOUR_AGO,
        organizationId: "o_1",
        userId: "u_1",
      }),
    ).resolves.toEqual([]);
  });

  it("releases old attempts that got an account, but no connected account", async () => {
    const live = await connected("s_live", { attemptedAt: HOUR_AGO, kind: "email" });
    await d1.client.sendingAccount.update({
      where: { id: live.id },
      data: { connectedAt: HOUR_AGO },
    });
    const over = await attempt("s_over", { attemptedAt: HOUR_AGO });
    await prove(over.id, "acc_over");
    const open = await attempt("s_open");
    await prove(open.id, "acc_open");
    await attempt("s_without", { attemptedAt: HOUR_AGO });

    await accounts().releaseAttempts(
      { kind: "email", organizationId: "o_1", userId: "u_1" },
      minutesAfter(-1),
    );
    await accounts().releaseUnproven({ attemptedUntil: HOUR_AGO, removedAt: NOW });

    await expect(removedIds()).resolves.toEqual([over.id]);
    await expect(removedIds({ removedSince: minutesAfter(1) })).resolves.toEqual([]);
  });

  it("releases every account without a living membership", async () => {
    await seedOrganization(d1.client, "o_deleted", { deletedAt: NOW });
    await seedOrganization(d1.client, "o_gone");
    await seedUser(d1.client, "u_gone");
    await seedUser(d1.client, "u_left");
    await seedMember(d1.client, "o_deleted", "u_1");
    await seedMember(d1.client, "o_gone", "u_1");
    await seedMember(d1.client, "o_1", "u_gone");
    await seedMember(d1.client, "o_1", "u_left");
    const kept = await connected("s_kept");
    const orphans = [
      await connected("s_deleted", { organizationId: "o_deleted" }),
      await connected("s_gone", { organizationId: "o_gone" }),
      await connected("s_user", { userId: "u_gone" }),
      await connected("s_left", { userId: "u_left" }),
    ];
    await d1.client.organization.delete({ where: { id: "o_gone" } });
    await d1.client.user.delete({ where: { id: "u_gone" } });
    await d1.client.organizationMember.deleteMany({ where: { userId: "u_left" } });

    await accounts().releaseWithoutMember(NOW);

    await expect(removedIds()).resolves.toEqual(sorted(...orphans));
    await expect(connectedIds()).resolves.toEqual([kept.id]);
  });

  it("keeps an unwanted account for removal, unless another row has it", async () => {
    const live = await connected("s_1");
    const unwanted = {
      kind: "linkedin",
      organizationId: "o_1",
      removedAt: NOW,
      userId: "u_1",
    } as const;
    const keep = async (state: string, unipileAccountId: string) =>
      accounts().keepUnwanted({ ...unwanted, state, unipileAccountId });

    await keep("s_2", "acc_s_1");
    await keep("s_3", "acc_second");
    await keep("s_4", "acc_second");

    await expect(connectedIds()).resolves.toEqual([live.id]);
    await expect(accounts().listRemoved({ after: "", limit: 10 })).resolves.toEqual([
      expect.objectContaining({ ...unwanted, state: "s_3", unipileAccountId: "acc_second" }),
    ]);
  });

  it("deletes old attempts, but never one that still has an account", async () => {
    await attempt("s_old", { attemptedAt: minutesAfter(-61) });
    const recent = await attempt("s_recent", { attemptedAt: HOUR_AGO });
    const held = await attempt("s_held", { attemptedAt: minutesAfter(-61) });
    await prove(held.id, "acc_held");
    await expect(accounts().hasAny()).resolves.toBe(true);

    await accounts().deleteAttemptsWithoutAccount(HOUR_AGO);

    const left = await d1.client.sendingAccount.findMany();
    expect(sorted(...left)).toEqual(sorted(recent, held));
  });

  it("notes on the leads who was asked to connect before their connections go", async () => {
    const owner = { organizationId: "o_1", productId: "p_1" };
    await seedProduct(d1.client, "p_1", "o_1");
    const old = await attempt("s_old", { attemptedAt: minutesAfter(-61) });
    const recent = await attempt("s_recent", { attemptedAt: HOUR_AGO });
    const seeds = [
      { account: old, id: "l_asked", relation: "requested" },
      { account: old, id: "l_stranger", relation: "stranger" },
      { account: recent, id: "l_kept", relation: "requested" },
    ] as const;

    for (const { account, id, relation } of seeds) {
      await seedLead(d1.client, id, owner);
      await d1.client.leadConnection.create({
        data: {
          address: "https://linkedin.com/in/odalys",
          leadId: id,
          organizationId: "o_1",
          readAt: NOW,
          relation,
          sendingAccountId: account.id,
        },
      });
    }

    await accounts().deleteAttemptsWithoutAccount(HOUR_AGO);

    const left = await d1.client.leadConnection.findMany();
    expect(left.map(({ leadId }) => leadId)).toEqual(["l_kept"]);
    const approached = await d1.client.lead.findMany({ where: { approachedAt: { not: null } } });
    expect(approached.map(({ id }) => id)).toEqual(["l_asked"]);
  });

  it("knows when there is no row at all", async () => {
    await expect(accounts().hasAny()).resolves.toBe(false);
  });

  it("outlives its organization and its member", async () => {
    const { id } = await connected("s_1");

    await d1.client.organization.delete({ where: { id: "o_1" } });
    await d1.client.user.delete({ where: { id: "u_1" } });

    await expect(accounts().findById(id)).resolves.toMatchObject({
      organizationId: null,
      unipileAccountId: "acc_s_1",
      userId: null,
    });
  });
});
