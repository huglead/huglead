import { Prisma, prisma, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import assert from "node:assert/strict";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteOldSignals, finishRemovals } from "../../src/engine/cleanup.js";
import { engineConstants } from "../../src/engine/constants.js";
import { profileHash } from "../../src/engine/person.js";
import { env } from "../../src/env.js";
import { storageService } from "../../src/services/storage.service.js";
import {
  newSignal,
  resetEngine,
  seedSubscriber,
  type Subscriber,
} from "../helpers/engine-source.js";

const { mockReportError } = vi.hoisted(() => ({ mockReportError: vi.fn() }));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
}));

const TEST_TIMEOUT_MS = 60_000;
const DAILY_LIMIT = 500 * 50;
const NOW = new Date("2026-06-20T07:00:00.000Z");
const OLD = new Date(NOW.getTime() - 30 * time.ONE_DAY - 1);
const YOUNG = new Date(NOW.getTime() - 30 * time.ONE_DAY);

async function seedSignals(prefix: string, count: number, createdAt: Date): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
    INSERT INTO "signal" (
      "id", "source", "externalId", "kind", "url", "text", "postedAt", "createdAt"
    )
    SELECT ${prefix} || i, 'reddit', ${prefix} || i, 'asking',
      'https://forum.example/posts/' || i, 'Invented post', ${createdAt}, ${createdAt}
    FROM n
  `);
}

async function seedGrade(
  { id: productId, organizationId }: Subscriber,
  signalId: string,
  data: Partial<Prisma.SignalGradeUncheckedCreateInput>,
): Promise<void> {
  await prisma.signalGrade.create({
    data: { campaignId: productId, productId, signalId, organizationId, createdAt: OLD, ...data },
  });
}

async function storedSignalIds(): Promise<string[]> {
  const signals = await prisma.signal.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  return signals.map(({ id }) => id);
}

beforeEach(async () => {
  mockReportError.mockClear();
  await resetEngine();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("the daily cleanup on D1 (integration)", () => {
  it(
    "works a backlog off up to its daily limit, and keeps leads and what is behind them",
    async () => {
      const finder = await seedSubscriber("finder");
      const other = await seedSubscriber("other");
      await seedSignals("old-", DAILY_LIMIT + 1, OLD);
      await seedSignals("young-", 1, YOUNG);
      await seedSignals("lead-", 1, OLD);
      const person = await prisma.person.create({
        data: { profileUrl: "https://forum.example/user/ada", createdAt: OLD },
      });
      const upserted = await repositories.lead.upsertForPerson({
        accountLimit: null,
        personKey: person.profileUrl,
        campaignId: finder.campaignId,
        productId: finder.id,
        organizationId: finder.organizationId,
        topScore: 90,
        topSignalId: "lead-1",
      });
      assert.ok(upserted !== null);
      const { lead } = upserted;
      await seedGrade(finder, "lead-1", { gradedAt: OLD, leadId: lead.id, score: 90 });
      await seedGrade(other, "lead-1", { gradedAt: OLD, score: 10 });
      await seedGrade(other, "young-1", { gradedAt: YOUNG, score: 10 });

      await deleteOldSignals(NOW);
      await expect(prisma.signal.count({ where: { createdAt: OLD } })).resolves.toBe(2);
      await expect(prisma.signalGrade.count()).resolves.toBe(3);

      for (const _run of ["finishes", "changes nothing"]) {
        await deleteOldSignals(NOW);
        await expect(storedSignalIds()).resolves.toEqual(["lead-1", "young-1"]);
        const grades = await prisma.signalGrade.findMany({ orderBy: { signalId: "asc" } });
        expect(grades.map(({ productId, signalId }) => [signalId, productId])).toEqual([
          ["lead-1", finder.id],
          ["young-1", other.id],
        ]);
      }

      await expect(repositories.lead.findById(lead.id)).resolves.toMatchObject({
        topSignalId: "lead-1",
      });
      await expect(prisma.person.count()).resolves.toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("deleting people without a lead on D1 (integration)", () => {
  it("deletes someone untouched for more than 90 days once their last lead is gone", async () => {
    const { id: productId, organizationId } = await seedSubscriber("finder");
    const other = await seedSubscriber("other");
    const longAgo = new Date(NOW.getTime() - 90 * time.ONE_DAY - 1);
    const justInTime = new Date(NOW.getTime() - 90 * time.ONE_DAY);
    const urlOf = (id: string) => `https://linkedin.com/in/${id}`;
    await prisma.person.createMany({
      data: ["gone", "led", "shared", "young"].map((id) => ({
        id,
        profileUrl: urlOf(id),
        email: `${id}@tern.example`,
        avatarUrl: `${env.CDN_URL}/people/${id}/photo.jpg`,
        updatedAt: id === "young" ? justInTime : longAgo,
      })),
    });
    const lead = { topScore: 80, messages: {} };
    await prisma.lead.createMany({
      data: [
        { ...lead, organizationId, productId, personKey: "company:a.example", personId: "gone" },
        { ...lead, organizationId, productId, personKey: urlOf("shared"), personId: "shared" },
        ...["led", "shared"].map((id) => ({
          ...lead,
          organizationId: other.organizationId,
          campaignId: other.id,
          productId: other.id,
          personKey: urlOf(id),
          personId: id === "shared" ? id : null,
        })),
      ],
    });
    const storedIds = async () =>
      (await prisma.person.findMany({ orderBy: { id: "asc" } })).map(({ id }) => id);

    const removeFolder = vi.spyOn(storageService, "deletePublicFolder");
    await deleteOldSignals(NOW);
    await expect(storedIds()).resolves.toEqual(["gone", "led", "shared", "young"]);
    expect(removeFolder).not.toHaveBeenCalled();

    await prisma.organization.delete({ where: { id: organizationId } });
    await deleteOldSignals(NOW);
    await expect(storedIds()).resolves.toEqual(["led", "shared", "young"]);
    expect(removeFolder).toHaveBeenCalledExactlyOnceWith("people/gone");
    await expect(prisma.lead.count()).resolves.toBe(2);
  });

  it("keeps someone until their pictures are deleted, and goes on with everyone else", async () => {
    const updatedAt = new Date(0);
    await prisma.person.createMany({
      data: Array.from({ length: engineConstants.cleanupPeopleBatchSize + 2 }, (_, index) => {
        const id = `p_${String(index).padStart(3, "0")}`;
        return {
          id,
          profileUrl: `https://linkedin.com/in/${id}`,
          avatarUrl: `${env.CDN_URL}/people/${id}/photo.jpg`,
          updatedAt,
        };
      }),
    });
    const elsewhere = "https://cdn.elsewhere.example/people/p_001/photo.jpg";
    await prisma.person.update({
      where: { id: "p_001" },
      data: { avatarUrl: elsewhere, updatedAt },
    });
    const storedIds = async () =>
      (await prisma.person.findMany({ orderBy: { id: "asc" } })).map(({ id }) => id);
    vi.spyOn(storageService, "deletePublicFolder").mockRejectedValueOnce(new Error("R2 is down"));

    await deleteOldSignals(NOW);

    await expect(storedIds()).resolves.toEqual(["p_000", "p_001"]);
    expect(mockReportError).toHaveBeenCalledTimes(2);

    for (const personId of ["p_000", "p_001"]) {
      expect(mockReportError).toHaveBeenCalledWith(expect.any(Error), {
        extra: { personId, phase: "person_photo_delete" },
      });
    }

    await deleteOldSignals(NOW);

    await expect(storedIds()).resolves.toEqual(["p_001"]);
  });
});

describe("finishing removals on D1 (integration)", () => {
  const KEPT = "https://linkedin.com/in/sam-example";
  const REMOVED = {
    person: "https://linkedin.com/in/only-person",
    lead: "https://linkedin.com/in/only-lead",
    signal: "https://linkedin.com/in/only-signal",
    member: "https://linkedin.com/in/ACoAAOnlyMember",
  };

  async function seedStored(): Promise<void> {
    const { id: productId, organizationId } = await seedSubscriber("finder");
    const lead = { productId, organizationId, topScore: 80, messages: {} };
    const linkedin = { source: "linkedin" } as const;
    await prisma.person.createMany({
      data: [{ profileUrl: REMOVED.person }, { profileUrl: KEPT }],
    });
    await prisma.lead.createMany({
      data: [REMOVED.lead, KEPT].map((personKey) => ({ ...lead, personKey })),
    });
    await prisma.signal.createMany({
      data: [
        { ...newSignal("only-signal", { authorProfileUrl: REMOVED.signal }), ...linkedin },
        {
          ...newSignal("only-member", {
            authorProfileUrl: "https://linkedin.com/in/only-name",
            authorMemberUrl: REMOVED.member,
          }),
          ...linkedin,
        },
        { ...newSignal("kept", { authorProfileUrl: KEPT }), ...linkedin },
      ],
    });
  }

  async function storedLinks() {
    const [people, leads, signals] = await Promise.all([
      prisma.person.findMany(),
      prisma.lead.findMany(),
      prisma.signal.findMany(),
    ]);

    return {
      people: people.map(({ profileUrl }) => profileUrl).toSorted(),
      leads: leads.map(({ personKey }) => personKey).toSorted(),
      signals: signals.map(({ externalId }) => externalId).toSorted(),
    };
  }

  async function addRemoved(createdAt: Date): Promise<void> {
    await prisma.removedPerson.createMany({
      data: Object.values(REMOVED).map((url) => ({ profileHash: profileHash(url), createdAt })),
    });
  }

  it("deletes what a removal of the last week left behind anywhere, and nothing about anyone else", async () => {
    await seedStored();
    await addRemoved(new Date(NOW.getTime() - time.ONE_WEEK));

    await finishRemovals(NOW);

    await expect(storedLinks()).resolves.toEqual({
      people: [KEPT],
      leads: [KEPT],
      signals: ["kept"],
    });
    const hash = profileHash("https://linkedin.com/in/only-name");
    await expect(repositories.removedPerson.findExisting([hash])).resolves.toEqual(new Set([hash]));
  });

  it("leaves everything alone when nobody was removed in the last week", async () => {
    await seedStored();
    await addRemoved(new Date(NOW.getTime() - time.ONE_WEEK - 1));
    const before = await storedLinks();

    await finishRemovals(NOW);

    await expect(storedLinks()).resolves.toEqual(before);
  });

  it("reaches a person beyond the first thousand stored links", async () => {
    await prisma.$executeRaw(Prisma.sql`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
      INSERT INTO "person" ("id", "profileUrl", "updatedAt")
      SELECT 'p_' || i, 'https://linkedin.com/in/a-' || i, ${NOW} FROM n
    `);
    await seedStored();
    await addRemoved(NOW);

    await finishRemovals(NOW);

    await expect(prisma.person.count()).resolves.toBe(1001);
    await expect(storedLinks()).resolves.toMatchObject({ leads: [KEPT], signals: ["kept"] });
  });
});
