import { beforeEach, describe, expect, it } from "vitest";
import {
  type SendingAccount,
  type SendingAccountFacts,
  SendingAccountRepository,
  type SendingAttempt,
} from "../../src/repositories/sending-account.repository.js";
import { seedMember, seedOrganization, seedUser } from "../helpers/d1-fixtures.js";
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

  it("deletes the account Unipile no longer has", async () => {
    const { id } = await connected("s_1");

    await accounts().deleteByUnipileAccountId("acc_s_1");

    await expect(accounts().findById(id)).resolves.toBeNull();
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
