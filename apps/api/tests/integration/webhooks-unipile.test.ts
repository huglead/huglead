import { httpStatus } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { failNextSend, sentJobs } from "../helpers/cloudflare-workers.js";
import { signUnipileEvent } from "../helpers/fake-unipile.js";
import { setUpSending, UNIPILE_SECRET } from "../helpers/sending.js";

const { mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");

const STATE = "state-1";
const ADDED = { payload: { account: { id: "acc_new" }, state: STATE } };

let attemptId: string;
let accountId: string;

async function post(body: string, signature?: string): Promise<Response> {
  return app.request("/api/webhooks/unipile", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signature === undefined ? {} : { "unipile-signature": signature }),
    },
    body,
  });
}

function signedWithout(part: string) {
  return (body: string) =>
    signUnipileEvent(body, UNIPILE_SECRET)
      .split(",")
      .filter((value) => !value.startsWith(`${part}=`))
      .join(",");
}

async function send(event: object): Promise<number> {
  const body = JSON.stringify(event);
  return (await post(body, signUnipileEvent(body, UNIPILE_SECRET))).status;
}

beforeEach(async () => {
  sentJobs.length = 0;
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  setUpSending();
  await prisma.sendingAccount.deleteMany();
  const attemptedAt = new Date();
  const attempt = { attemptedAt, kind: "linkedin", organizationId: null, userId: null } as const;
  const open = await prisma.sendingAccount.create({ data: { ...attempt, state: STATE } });
  const known = await prisma.sendingAccount.create({
    data: { ...attempt, state: randomUUID(), unipileAccountId: "acc_known" },
  });
  attemptId = open.id;
  accountId = known.id;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await prisma.sendingAccount.deleteMany();
  await prisma.$disconnect();
});

describe("POST /api/webhooks/unipile (integration)", () => {
  it("queues one job for the attempt an added account names", async () => {
    await expect(send({ type: "account.add", ...ADDED })).resolves.toBe(httpStatus.OK);

    expect(sentJobs).toEqual([
      { type: "sending.added", sendingAccountId: attemptId, unipileAccountId: "acc_new" },
    ]);
  });

  it.each([
    "account.reconnect",
    "account.locked",
    "account.unlocked",
    "account.status.disconnected",
    "account.status.something_new",
  ])("queues one look at the account after %s", async (type) => {
    await expect(send({ type, account_id: "acc_known", payload: {} })).resolves.toBe(httpStatus.OK);

    expect(sentJobs).toEqual([{ type: "sending.look", sendingAccountId: accountId }]);
  });

  it.each([
    { name: "another type", event: { type: "message.update", account_id: "acc_known" } },
    { name: "an unknown account", event: { type: "account.reconnect", account_id: "acc_other" } },
    {
      name: "a bounced email Huglead didn't send",
      event: {
        type: "email.new.bounce",
        account_id: "acc_known",
        payload: { addresses: ["a@b.c"] },
      },
    },
    {
      name: "a state nobody made",
      event: { type: "account.add", payload: { account: { id: "acc_new" }, state: "other" } },
    },
    {
      name: "an account without a state, added by hand",
      event: { type: "account.add", payload: { account: { id: "acc_new" } } },
    },
  ])("takes an event of $name and leaves nothing behind", async ({ event }) => {
    await expect(send(event)).resolves.toBe(httpStatus.OK);

    expect(sentJobs).toEqual([]);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it.each([
    { name: "no signature", signature: () => undefined },
    { name: "another secret", signature: (body: string) => signUnipileEvent(body, "other") },
    { name: "another body", signature: () => signUnipileEvent("{}", UNIPILE_SECRET) },
    { name: "no timestamp", signature: signedWithout("t") },
    { name: "no hash", signature: signedWithout("v0") },
    { name: "an empty hash", signature: () => "t=1,v0=" },
    { name: "a hash outside ASCII", signature: () => `t=1,v0=${"é".repeat(32)}` },
  ])("refuses an event with $name with 401", async ({ signature }) => {
    const body = JSON.stringify({ type: "account.add", ...ADDED });

    const response = await post(body, signature(body));

    expect(response.status).toBe(httpStatus.UNAUTHORIZED);
    await expect(response.json()).resolves.toEqual({ success: false });
    expect(sentJobs).toEqual([]);
  });

  it("takes an event signed long ago, and one signed with two secrets", async () => {
    const body = JSON.stringify({ type: "account.add", ...ADDED });
    const [timestamp, signature] = signUnipileEvent(body, UNIPILE_SECRET, "1").split(",");

    const response = await post(body, `${timestamp}, v0=${"0".repeat(64)}, ${signature}`);

    expect(response.status).toBe(httpStatus.OK);
    expect(sentJobs).toHaveLength(1);
  });

  it.each(["UNIPILE_API_KEY", "UNIPILE_WEBHOOK_SECRET"] as const)(
    "refuses every event with 401 without %s",
    async (name) => {
      env[name] = undefined;

      await expect(send({ type: "account.add", ...ADDED })).resolves.toBe(httpStatus.UNAUTHORIZED);
      expect(sentJobs).toEqual([]);
    },
  );

  it("takes events for a user whose flag is off", async () => {
    env.FEATURE_FLAGS_ON = [];

    await expect(send({ type: "account.add", ...ADDED })).resolves.toBe(httpStatus.OK);
    expect(sentJobs).toHaveLength(1);
  });

  it("takes a mail far bigger than any other request, up to 5 MB", async () => {
    const mail = (bytes: number) => ({
      type: "email.new",
      account_id: "acc_known",
      payload: { email: { body: "a".repeat(bytes) } },
    });

    await expect(send(mail(4 * 1024 * 1024))).resolves.toBe(httpStatus.OK);
    await expect(send(mail(5 * 1024 * 1024))).resolves.toBe(httpStatus.CONTENT_TOO_LARGE);
  });

  it.each([
    { name: "that isn't JSON", body: "secret", type: "unknown" },
    {
      name: "without an account",
      body: `{"type":"account.add","payload":{}}`,
      type: "account.add",
    },
    { name: "without an account id", body: `{"type":"account.locked"}`, type: "account.locked" },
    {
      name: "without a payload",
      body: `{"type":"email.new.bounce","account_id":"acc_known"}`,
      type: "email.new.bounce",
    },
    {
      name: "of an account it doesn't name",
      body: `{"type":"account.remove","payload":{}}`,
      type: "account.remove",
    },
  ])("lets Unipile send an event $name again, and reports its type alone", async (event) => {
    const response = await post(event.body, signUnipileEvent(event.body, UNIPILE_SECRET));

    expect(response.status).toBe(httpStatus.BAD_REQUEST);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "A Unipile event can't be read",
      "error",
      { extra: { type: event.type } },
    );
  });

  it("lets Unipile send an event again that couldn't be queued", async () => {
    failNextSend(new Error("Queue unavailable"));

    await expect(send({ type: "account.add", ...ADDED })).resolves.toBe(
      httpStatus.INTERNAL_SERVER_ERROR,
    );
    await expect(send({ type: "account.add", ...ADDED })).resolves.toBe(httpStatus.OK);
    expect(sentJobs).toHaveLength(1);
  });
});
