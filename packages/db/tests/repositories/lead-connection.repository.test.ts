import type { LeadMessageState, LeadRelation, LeadStatus } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type ConnectionRead,
  LeadConnectionRepository,
} from "../../src/repositories/lead-connection.repository.js";
import { seedLead, seedOrganization, seedProduct, seedUser } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-12-28T12:00:00.000Z");
const AT = { leadId: "l_1", sendingAccountId: "a_1" };
const READ: ConnectionRead = {
  ...AT,
  address: "https://linkedin.com/in/odalys",
  id: "c_1",
  organizationId: "o_1",
  readAt: NOW,
};
const REQUESTED = { acceptedAt: null, personId: "p_1", relation: "requested" } as const;

function minutesAfter(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * 60_000);
}

function connections(): LeadConnectionRepository {
  return new LeadConnectionRepository(d1.client);
}

async function seedLinkedin(id: string, userId: string): Promise<void> {
  await d1.client.sendingAccount.create({
    data: {
      id,
      attemptedAt: NOW,
      connectedAt: NOW,
      kind: "linkedin",
      organizationId: "o_1",
      state: `state_${id}`,
      unipileAccountId: `acc_${id}`,
      userId,
    },
  });
}

async function seedReadyLead(id: string): Promise<void> {
  await seedLead(d1.client, id, { organizationId: "o_1", productId: "p_1" }, { status: "ready" });
}

async function seedMessage(
  data: Partial<Prisma.LeadMessageUncheckedCreateInput> = {},
): Promise<void> {
  await d1.client.leadMessage.create({
    data: {
      ...AT,
      channel: "direct",
      direction: "outgoing",
      kind: "request",
      occurredAt: NOW,
      organizationId: "o_1",
      personId: "p_1",
      pressId: "press_1",
      sendTo: READ.address,
      state: "sent",
      text: "",
      ...data,
    },
  });
}

async function accept(acceptedAt: Date, unipileAccountId = "acc_a_1", personId = "p_1") {
  await connections().accept({ acceptedAt, personId, unipileAccountId });
}

beforeEach(async () => {
  await seedOrganization(d1.client, "o_1");
  await seedUser(d1.client, "u_1");
  await seedUser(d1.client, "u_2");
  await seedProduct(d1.client, "p_1", "o_1");
  await seedReadyLead("l_1");
  await seedLinkedin("a_1", "u_1");
  await seedLinkedin("a_2", "u_2");
});

describe("reading how an account knows a lead", () => {
  it("is claimed by one of many that saw the same state", async () => {
    const claimAll = async (readAt: Date, before: Pick<ConnectionRead, "readAt"> | null) => {
      const claims = await Promise.all(
        Array.from({ length: 6 }, async (_, tab) =>
          connections().claimRead({ ...READ, id: `c_${String(tab)}`, readAt }, before),
        ),
      );

      return claims.filter(Boolean).length;
    };

    await expect(claimAll(NOW, null)).resolves.toBe(1);
    await expect(claimAll(minutesAfter(1), null)).resolves.toBe(0);
    await expect(claimAll(minutesAfter(1), READ)).resolves.toBe(1);
    await expect(d1.client.leadConnection.count()).resolves.toBe(1);
  });

  it("keeps what was known while the same profile is read again, and forgets another one's", async () => {
    await connections().claimRead(READ, null);
    await connections().saveFound(READ, { ...REQUESTED, relation: "connected", acceptedAt: NOW });
    const again = { ...READ, readAt: minutesAfter(1) };
    await connections().claimRead(again, READ);
    await expect(connections().find(AT)).resolves.toMatchObject({
      acceptedAt: NOW,
      personId: "p_1",
      readAt: minutesAfter(1),
      relation: "connected",
    });

    const other = { ...READ, address: "https://linkedin.com/in/robin", readAt: minutesAfter(2) };
    await connections().claimRead(other, again);
    await expect(connections().find(AT)).resolves.toMatchObject({
      acceptedAt: null,
      address: other.address,
      personId: null,
      relation: null,
    });
  });

  it("notes on the lead who was asked or is connected, before it reads again", async () => {
    const sayings = ["requested", "connected", "stranger", "asked"] as const;

    for (const relation of sayings) {
      const read = { ...READ, id: `c_${relation}`, leadId: relation };
      await seedReadyLead(relation);
      await connections().claimRead(read, null);
      await connections().saveFound(read, { ...REQUESTED, relation });
      await connections().claimRead({ ...read, readAt: minutesAfter(1) }, read);
    }

    const approached = await d1.client.lead.findMany({
      orderBy: { id: "asc" },
      where: { approachedAt: { not: null } },
    });
    expect(approached.map(({ id }) => id)).toEqual(["connected", "requested"]);
    const [first] = approached;
    await connections().claimRead(
      { ...READ, leadId: "connected", readAt: minutesAfter(2) },
      { readAt: minutesAfter(1) },
    );
    await expect(
      d1.client.lead.findUniqueOrThrow({ where: { id: "connected" } }),
    ).resolves.toMatchObject({ approachedAt: first?.approachedAt });
  });

  it("saves only what the last reading found", async () => {
    await connections().claimRead(READ, null);
    await connections().claimRead({ ...READ, readAt: minutesAfter(1) }, READ);
    await connections().saveFound(READ, REQUESTED);
    await expect(connections().find(AT)).resolves.toMatchObject({ relation: null });
  });

  it("is a member's own, while the account is connected", async () => {
    await connections().claimRead(READ, null);
    const own = { leadId: "l_1", organizationId: "o_1", userId: "u_1" };

    await expect(connections().findForMember(own)).resolves.toMatchObject({ leadId: "l_1" });
    await expect(connections().findForMember({ ...own, userId: "u_2" })).resolves.toBeNull();
    await expect(
      connections().findForMember({ ...own, organizationId: "o_2" }),
    ).resolves.toBeNull();
    await d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } });
    await expect(connections().findForMember(own)).resolves.toBeNull();
  });
});

describe("a new connection of an account", () => {
  beforeEach(async () => {
    await connections().claimRead(READ, null);
    await connections().saveFound(READ, REQUESTED);
  });

  it("is an accepted request when Huglead sent one, however often it is told", async () => {
    await seedMessage();
    await accept(minutesAfter(5));
    await accept(minutesAfter(9));

    await expect(connections().find(AT)).resolves.toMatchObject({
      acceptedAt: minutesAfter(5),
      relation: "connected",
    });
  });

  it("outlives a reading that began before it", async () => {
    await seedMessage();
    await accept(minutesAfter(5));
    await connections().saveFound(READ, REQUESTED);

    await expect(connections().find(AT)).resolves.toMatchObject({ relation: "connected" });
  });

  it.each<[string, () => Promise<void>]>([
    ["nobody asked from Huglead", async () => accept(NOW)],
    ["someone else", async () => seedMessage().then(async () => accept(NOW, "acc_a_1", "p_2"))],
    ["another account", async () => seedMessage().then(async () => accept(NOW, "acc_a_2"))],
    [
      "a request that was for someone else",
      async () => seedMessage({ personId: "p_2" }).then(async () => accept(NOW)),
    ],
    [
      "a request that never went out",
      async () => seedMessage({ state: "failed" }).then(async () => accept(NOW)),
    ],
    [
      "a request that wasn't found",
      async () => seedMessage({ state: "not_found" }).then(async () => accept(NOW)),
    ],
    [
      "a message instead of a request",
      async () => seedMessage({ kind: "first" }).then(async () => accept(NOW)),
    ],
    [
      "an account that is gone",
      async () => {
        await seedMessage();
        await d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } });
        await accept(NOW);
      },
    ],
  ])("changes nothing for %s", async (_whose, tell) => {
    await tell();
    await expect(connections().find(AT)).resolves.toMatchObject(REQUESTED);
  });
});

describe("the leads who accepted a member's request", () => {
  const list = async (userId = "u_1", limit = 5, leavesOutSequences = false) => {
    const accepted = await connections().listAccepted({
      leavesOutSequences,
      limit,
      organizationId: "o_1",
      userId,
    });

    return accepted.map(({ leadId }) => leadId);
  };

  const seedAccepted = async (
    leadId: string,
    minutes: number,
    relation: LeadRelation = "connected",
  ) => {
    const read = { ...READ, id: `c_${leadId}`, leadId };
    await connections().claimRead(read, null);
    await connections().saveFound(read, {
      acceptedAt: minutesAfter(minutes),
      personId: "p_1",
      relation,
    });
  };

  it("are listed newest first, for that member alone", async () => {
    await seedReadyLead("l_2");
    await seedReadyLead("l_3");
    await seedAccepted("l_1", 1);
    await seedAccepted("l_2", 3);
    await seedAccepted("l_3", 2);

    await expect(list()).resolves.toEqual(["l_2", "l_3", "l_1"]);
    await expect(list("u_1", 2)).resolves.toEqual(["l_2", "l_3"]);
    await expect(list("u_2")).resolves.toEqual([]);
  });

  it("leaves out whom a sequence goes on for, when asked to", async () => {
    await seedReadyLead("l_2");
    await seedAccepted("l_1", 1);
    await seedAccepted("l_2", 2);
    await d1.client.sequenceLead.createMany({
      data: [
        { campaignId: "p_1", enteredAt: NOW, leadId: "l_1", stepId: "step" },
        { campaignId: "p_1", enteredAt: NOW, leadId: "l_2", outcome: "stopped" },
      ],
    });

    await expect(list("u_1", 5, true)).resolves.toEqual(["l_2"]);
    await expect(list()).resolves.toEqual(["l_2", "l_1"]);
  });

  it("leaves out who is only connected, and who isn't any more", async () => {
    await seedReadyLead("l_2");
    await seedAccepted("l_1", 1, "stranger");
    await connections().claimRead({ ...READ, id: "c_2", leadId: "l_2" }, null);
    await connections().saveFound(
      { ...READ, leadId: "l_2" },
      { acceptedAt: null, personId: "p_1", relation: "connected" },
    );

    await expect(list()).resolves.toEqual([]);
  });

  it.each<[LeadStatus, boolean]>([
    ["ready", true],
    ["contacted", true],
    ["replied", true],
    ["meeting", true],
    ["won", false],
    ["rejected", false],
    ["hidden", false],
    ["new", false],
  ])("lists a lead that is %s: %s", async (status, expected) => {
    await seedAccepted("l_1", 1);
    await d1.client.lead.update({ where: { id: "l_1" }, data: { status } });
    await expect(list()).resolves.toEqual(expected ? ["l_1"] : []);
  });

  it.each<[LeadMessageState, boolean]>([
    ["sent", false],
    ["sending", false],
    ["unconfirmed", false],
    ["unchecked", false],
    ["failed", true],
    ["not_found", true],
  ])("lists a lead whose message is %s: %s", async (state, expected) => {
    await seedAccepted("l_1", 1);
    await seedMessage();
    await seedMessage({ kind: "first", state, text: "Hi" });
    await expect(list()).resolves.toEqual(expected ? ["l_1"] : []);
  });

  it("leaves out a lead written to by hand on LinkedIn, and not one written to elsewhere", async () => {
    await seedAccepted("l_1", 1);
    const sentBy = async (sentChannel: "direct" | "email") =>
      d1.client.lead.update({ where: { id: "l_1" }, data: { sentChannel, sentText: "Hi" } });

    await sentBy("email");
    await expect(list()).resolves.toEqual(["l_1"]);
    await sentBy("direct");
    await expect(list()).resolves.toEqual([]);
  });
});
