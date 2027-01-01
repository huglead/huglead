import { httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { failNextObjectCall } from "../helpers/durable-objects.js";
import { installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession, mockReportError } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);

const FLAGS_URL = "https://eu.i.posthog.com/flags?v=2";
const FLAG = "send-from-huglead";
const POSTHOG_KEY = "phc_test";
const OFF = { status: "off" };
const ON = {
  status: "on",
  accounts: [
    { id: null, kind: "linkedin", state: "not_connected", name: null, isSlow: false },
    { id: null, kind: "email", state: "not_connected", name: null, isSlow: false },
  ],
  accepted: [],
};

let organization: OrganizationRoster;
let asked: unknown[];

function flagsFor(...userIds: string[]): void {
  routeFetch(FLAGS_URL, async (request) => {
    const body = await request.json();
    asked.push(body);
    const enabled = userIds.includes(Object(body).distinct_id);

    return Response.json({ flags: { [FLAG]: { key: FLAG, enabled }, other: { enabled: true } } });
  });
}

function answerFlags(answer: () => Promise<Response>): void {
  routeFetch(FLAGS_URL, answer);
}

async function ask(user: SessionTestUser): Promise<unknown> {
  const response = await web(user, "GET", `/organizations/${organization.organizationId}/sending`);
  await settleBackgroundWork();
  expect(response.status).toBe(httpStatus.OK);

  return Object(await response.json()).data;
}

async function statusOf(
  user: SessionTestUser,
  path: string,
  body?: object,
  method = "POST",
): Promise<number> {
  const base = `/organizations/${organization.organizationId}/sending/connections`;
  return (await web(user, method, `${base}${path}`, body)).status;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  mockReportError.mockClear();
  installFetchRoutes();
  asked = [];
  env.POSTHOG_KEY = POSTHOG_KEY;
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_WEBHOOK_SECRET = "unipile-secret";
  env.FEATURE_FLAGS_ON = [];
  organization = await seedPaidOrganization();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("the flag of sending from Huglead (integration)", () => {
  it("is on for one user and off for the owner next to them, and PostHog gets ids alone", async () => {
    const { member, owner } = organization;
    flagsFor(member.id);

    await expect(ask(member)).resolves.toEqual(ON);
    await expect(ask(owner)).resolves.toEqual(OFF);
    expect(asked).toEqual([
      { api_key: POSTHOG_KEY, distinct_id: member.id },
      { api_key: POSTHOG_KEY, distinct_id: member.id },
      { api_key: POSTHOG_KEY, distinct_id: owner.id },
    ]);
  });

  it("follows PostHog within a minute, and asks once a minute at most for each flag", async () => {
    const { member } = organization;
    flagsFor(member.id);
    await ask(member);
    flagsFor();

    vi.setSystemTime(Date.now() + time.ONE_MINUTE - 1);
    await expect(ask(member)).resolves.toEqual(ON);
    expect(asked).toHaveLength(2);

    vi.setSystemTime(Date.now() + 1);
    await expect(ask(member)).resolves.toEqual(OFF);

    flagsFor(member.id);
    await expect(ask(member)).resolves.toEqual(OFF);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await expect(ask(member)).resolves.toEqual(ON);
  });

  it("is off for as long as PostHog has no such flag, without a report", async () => {
    answerFlags(async () => Response.json({ flags: { other: { enabled: true } } }));

    await expect(ask(organization.member)).resolves.toEqual(OFF);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "an error",
      answer: async () => Response.json({}, { status: httpStatus.SERVICE_UNAVAILABLE }),
    },
    { name: "something that isn't JSON", answer: async () => new Response("<html>") },
    {
      name: "another shape",
      answer: async () => Response.json({ featureFlags: { [FLAG]: true } }),
    },
    {
      name: "a flag it can't read",
      answer: async () => Response.json({ flags: { [FLAG]: true } }),
    },
    {
      name: "a flag it couldn't compute",
      answer: async () => Response.json({ errorsWhileComputingFlags: true, flags: {} }),
    },
    { name: "nothing at all", answer: async () => Promise.reject(new TypeError("fetch failed")) },
  ])(
    "is off when PostHog answers with $name, and asks again a minute later",
    async ({ answer }) => {
      const { member } = organization;
      answerFlags(answer);

      await expect(ask(member)).resolves.toEqual(OFF);
      expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        extra: { flag: FLAG, phase: "feature_flag" },
      });

      flagsFor(member.id);
      vi.setSystemTime(Date.now() + time.ONE_MINUTE - 1);
      await expect(ask(member)).resolves.toEqual(OFF);
      expect(asked).toEqual([]);
      vi.setSystemTime(Date.now() + 1);
      await expect(ask(member)).resolves.toEqual(ON);
      expect(mockReportError).toHaveBeenCalledOnce();
    },
  );

  it("is off when PostHog takes longer than two seconds", async () => {
    const limits: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      limits.push(ms);
      return AbortSignal.abort(new DOMException("Too late", "TimeoutError"));
    });
    answerFlags(async () => Promise.reject(new DOMException("Too late", "TimeoutError")));

    await expect(ask(organization.member)).resolves.toEqual(OFF);
    expect(limits).toEqual([2 * time.ONE_SECOND]);
    vi.mocked(AbortSignal.timeout).mockRestore();
  });

  it("is off without a PostHog key, and asks nobody", async () => {
    env.POSTHOG_KEY = undefined;

    await expect(ask(organization.member)).resolves.toEqual(OFF);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("is off when what was kept can't be read", async () => {
    const { member } = organization;
    flagsFor(member.id);
    failNextObjectCall({ action: "read", name: `feature:${FLAG}:${member.id}` });

    await expect(ask(member)).resolves.toEqual(OFF);
    await expect(ask(member)).resolves.toEqual(ON);
  });

  it("is on for everyone where local work turned it on, without asking PostHog", async () => {
    env.FEATURE_FLAGS_ON = ["another-flag", FLAG];
    env.POSTHOG_KEY = undefined;

    await expect(ask(organization.owner)).resolves.toEqual(ON);
  });
});

describe("who gets an answer about sending (integration)", () => {
  it("answers every other route with 404 while the flag is off", async () => {
    flagsFor();

    await expect(statusOf(organization.member, "", { kind: "linkedin" })).resolves.toBe(
      httpStatus.NOT_FOUND,
    );
    await expect(
      statusOf(organization.member, "/confirm", { accountId: "acc_1", state: "s_1" }),
    ).resolves.toBe(httpStatus.NOT_FOUND);
    await expect(
      statusOf(organization.member, `/${randomUUID()}`, undefined, "DELETE"),
    ).resolves.toBe(httpStatus.NOT_FOUND);
  });

  it.each(["UNIPILE_API_KEY", "UNIPILE_WEBHOOK_SECRET"] as const)(
    "says sending isn't available without %s",
    async (name) => {
      flagsFor(organization.member.id);
      env[name] = undefined;

      await expect(ask(organization.member)).resolves.toEqual({ status: "unavailable" });
    },
  );

  it("asks PostHog nothing about a stranger, or about connecting after the plan ended", async () => {
    flagsFor(organization.member.id);
    const other = await seedPaidOrganization();
    const path = `/organizations/${organization.organizationId}/sending`;

    expect((await web(other.owner, "GET", path)).status).toBe(httpStatus.NOT_FOUND);
    await endPlan(organization);
    await expect(statusOf(organization.member, "", { kind: "linkedin" })).resolves.toBe(
      httpStatus.PAYMENT_REQUIRED,
    );
    expect(asked).toEqual([]);
  });

  it("refuses a kind of account it doesn't know", async () => {
    flagsFor(organization.member.id);

    await expect(statusOf(organization.member, "", { kind: "whatsapp" })).resolves.toBe(
      httpStatus.BAD_REQUEST,
    );
  });
});
