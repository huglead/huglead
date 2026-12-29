import type { LeadWithContext, Signal } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema } from "@huglead/shared/dtos";
import type { PostLeadCommentBody } from "@huglead/shared/validators";
import fc from "fast-check";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { written } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import type { UnipileFailure } from "../helpers/fake-unipile-part.js";
import type { FakeUnipile } from "../helpers/fake-unipile.js";
import {
  leadMessageClient,
  leadState,
  lookAfter,
  seedEmailLead,
  seedReadyLead,
  storedMessage,
  timesContacted,
} from "../helpers/lead-email.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sendingClient, setUpSending } from "../helpers/sending.js";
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
  reportMessage: vi.fn(),
}));

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { env } = await import("../../src/env.js");
const { readClaim } = await import("../../src/lib/claims.js");
const { cronExpressions, runCron } = await import("../../src/cron.js");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const client = leadMessageClient(web);
const { conversation } = client;

const POST_ID = "activity:7312345678901234567";
const POST_URL =
  "https://www.linkedin.com/posts/tobin-example_invoices-activity-7312345678901234567-AbCd";
const TEXT = "We had the same trouble with late invoices.\n\nHappy to share what worked.";
const SENT = { sentChannel: "reply", sentText: TEXT, status: "contacted" };
const UNTOUCHED = { sentChannel: null, sentText: null, status: "ready" };

const GONE: UnipileFailure = {
  status: httpStatus.NOT_FOUND,
  type: "provider/resource_not_found",
};
const BUSY: UnipileFailure = {
  status: httpStatus.SERVICE_UNAVAILABLE,
  type: "provider/service_unavailable",
};
const REFUSED: UnipileFailure = {
  status: httpStatus.FORBIDDEN,
  type: "provider/insufficient_permissions",
};

interface CommentLeadSeed {
  signal?: Partial<Signal>;
  text?: string;
}

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;
let post: ReturnType<FakeUnipile["posts"]["publish"]>;

async function seedCommentLead({ signal, text = TEXT }: CommentLeadSeed = {}) {
  return seedReadyLead(organization, {
    lead: { messages: { reply: written(text) } },
    signal: { externalId: `post:${randomUUID()}`, source: "linkedin", url: POST_URL, ...signal },
  });
}

function seen(
  after: string | null = null,
  change: Partial<PostLeadCommentBody> = {},
): PostLeadCommentBody {
  return { address: POST_URL, after, text: TEXT, ...change };
}

async function press(lead: LeadWithContext, body = seen(), user = member) {
  return client.comment(user, lead, body);
}

async function pressedId(lead: LeadWithContext): Promise<string> {
  return (await storedMessage(lead.id, "reply")).pressId;
}

async function check(lead: LeadWithContext, user = member) {
  return client.check(user, lead, "reply");
}

async function lookLater(lead: LeadWithContext, minutes: 1 | 5 | 15): Promise<void> {
  await lookAfter(lead.id, minutes, "reply");
}

function postCalls(): Request[] {
  return unipile.requests.filter(({ url }) => new URL(url).pathname.includes("/posts/"));
}

function commentCalls(): Request[] {
  return postCalls().filter(({ method }) => method === "POST");
}

function errorAnswer({ status, type }: UnipileFailure): Response {
  return Response.json({ object: "Error", type, status, title: type }, { status });
}

function loseNextAnswer(): void {
  unipile.posts.loseNextAnswer(async () => errorAnswer(BUSY));
}

async function pressWithoutAnswer(): Promise<LeadWithContext> {
  const lead = await seedCommentLead();
  loseNextAnswer();
  await press(lead);

  return lead;
}

async function pressNotFound(): Promise<LeadWithContext> {
  const lead = await pressWithoutAnswer();
  unipile.posts.comments.length = 0;
  await lookLater(lead, 15);

  return lead;
}

async function connect(user = member): Promise<string> {
  return (await accounts.connect(unipile, user, organization, "linkedin")).accountId;
}

async function linkedinState(): Promise<string | undefined> {
  const listed = await accounts.accounts(member, organization);
  return listed.find(({ kind }) => kind === "linkedin")?.state;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  serveDurableObjects();
  sentJobs.length = 0;
  mockReportError.mockClear();
  unipile = setUpSending();
  post = unipile.posts.publish(POST_ID);
  organization = await seedPaidOrganization();
  ({ member } = organization);
});

afterEach(async () => {
  await settleBackgroundWork();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("one press on Post comment (integration)", () => {
  it("puts exactly the shown text on the lead's post, and marks the lead contacted", async () => {
    const accountId = await connect();
    unipile.posts.publish("activity:7399999999999999999");
    const lead = await seedCommentLead();

    await expect(press(lead)).resolves.toMatchObject({
      message: { failure: null, sendTo: POST_URL, state: "sent", subject: null, text: TEXT },
      status: httpStatus.OK,
    });

    const [read, call, ...others] = postCalls();
    expect(others).toEqual([]);
    expect(read?.method).toBe("GET");
    expect(read?.headers.get("cache-control")).toBe("no-cache");
    expect(decodeURIComponent(new URL(read?.url ?? "").pathname)).toBe(
      `/v2/${accountId}/posts/${POST_ID}`,
    );
    expect(call?.method).toBe("POST");
    expect(new URL(call?.url ?? "").pathname).toBe(`/v2/${accountId}/posts/${post.id}/comments`);
    await expect(call?.json()).resolves.toEqual({ text: TEXT });
    expect(unipile.posts.comments).toMatchObject([{ postId: post.id, text: TEXT }]);

    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    await expect(timesContacted(lead.id)).resolves.toBe(1);
    await expect(storedMessage(lead.id, "reply")).resolves.toMatchObject({
      unipileMessageId: unipile.posts.comments[0]?.id,
    });
  });

  it.each([
    {
      nativeId: "ugcPost:7387654321098765432",
      url: "https://www.linkedin.com/posts/tobin-example_invoices-ugcPost-7387654321098765432-AbCd",
    },
    { nativeId: POST_ID, url: `https://www.linkedin.com/feed/update/urn:li:${POST_ID}` },
  ])("asks for the post $nativeId at $url", async ({ nativeId, url }) => {
    await connect();
    const { id } = unipile.posts.publish(nativeId);
    const lead = await seedCommentLead({ signal: { url } });

    await expect(press(lead, seen(null, { address: url }))).resolves.toMatchObject({
      message: { state: "sent" },
    });
    expect(unipile.posts.comments).toMatchObject([{ postId: id }]);
  });

  it.each([
    { name: "no id", body: "{}" },
    { name: "nothing in it", body: "" },
  ])("counts as sent when the 201 has $name", async ({ body }) => {
    await connect();
    const lead = await seedCommentLead();
    unipile.posts.loseNextAnswer(async () => new Response(body, { status: httpStatus.CREATED }));

    await expect(press(lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });
});

describe("a post that can't be commented on (integration)", () => {
  it.each([
    {
      failure: "comments_closed",
      name: "its author closed the comments",
      prepare: () => Object.assign(post, { takesComments: false }),
      calls: 0,
    },
    {
      failure: "post_gone",
      name: "it is gone",
      prepare: () => {
        unipile.posts.remove(POST_ID);
      },
      calls: 0,
    },
    {
      failure: "post_gone",
      name: "it goes in between",
      prepare: () => {
        unipile.posts.refuseNextComment(GONE);
      },
      calls: 1,
    },
  ])("gets nothing when $name, says why, and stays Ready", async ({ calls, failure, prepare }) => {
    await connect();
    const lead = await seedCommentLead();
    prepare();

    await expect(press(lead)).resolves.toMatchObject({ message: { failure, state: "failed" } });
    expect(commentCalls()).toHaveLength(calls);
    expect(unipile.posts.comments).toEqual([]);
    expect(mockReportError).not.toHaveBeenCalled();
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { failure } });
    await expect(conversation(organization.owner, lead)).resolves.toMatchObject({
      message: { failure: null, state: "failed" },
    });
  });

  it.each([
    { name: "LinkedIn doesn't answer", answer: async () => errorAnswer(BUSY) },
    {
      name: "LinkedIn is busy",
      answer: async () =>
        errorAnswer({
          status: httpStatus.TOO_MANY_REQUESTS,
          type: "provider/too_many_requests",
        }),
    },
    { name: "the connection is cut", answer: async () => Promise.reject(new TypeError("cut")) },
    { name: "the answer can't be read", answer: async () => new Response("<html></html>") },
    {
      name: "the answer doesn't say whether it takes comments",
      answer: async () => Response.json({ object: "Post", id: "post_1", permissions: {} }),
    },
  ])("is never posted to blindly when $name", async ({ answer }) => {
    await connect();
    const lead = await seedCommentLead();
    unipile.answerNextWith(answer);

    const { message } = await press(lead);

    expect(message).toMatchObject({ failure: "unavailable", state: "failed" });
    expect(commentCalls()).toEqual([]);
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(press(lead, seen(message?.pressId))).resolves.toMatchObject({
      message: { state: "sent" },
    });
  });

  it("can be tried again after LinkedIn refused the comment", async () => {
    await connect();
    const lead = await seedCommentLead();
    unipile.posts.refuseNextComment(REFUSED);

    const { message } = await press(lead);

    expect(message).toMatchObject({ failure: "refused", state: "failed" });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(press(lead, seen(message?.pressId))).resolves.toMatchObject({
      message: { failure: null, state: "sent" },
    });
    expect(unipile.posts.comments).toHaveLength(1);
  });
});

describe("a comment Huglead doesn't post for anyone (integration)", () => {
  it.each<{ name: string } & CommentLeadSeed>([
    {
      name: "to a lead found through their own comment",
      signal: {
        externalId: `comment:${randomUUID()}`,
        kind: "engaging_own",
        url: `https://www.linkedin.com/feed/update/urn:li:${POST_ID}?commentUrn=73`,
      },
    },
    {
      name: "to a lead whose own comment has the address of the post",
      signal: { externalId: `comment:${randomUUID()}`, kind: "engaging_own" },
    },
    {
      name: "without a known number in the address",
      signal: {
        url: "https://www.linkedin.com/posts/tobin-example_invoices-share-7312345678901234567-AbCd",
      },
    },
    {
      name: "on another site",
      signal: { source: "x", url: "https://x.com/tobin/status/7312345678901234567" },
    },
    { name: "with a name after an @", text: "Ask @robin, he solved this." },
  ])("isn't posted $name, even when it is asked for", async ({ signal, text = TEXT }) => {
    await connect();
    const lead = await seedCommentLead({ signal, text });
    const address = signal?.url ?? POST_URL;

    await expect(press(lead, seen(null, { address, text }))).resolves.toEqual({
      message: undefined,
      status: httpStatus.OK,
    });
    expect(postCalls()).toEqual([]);
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
  });

  it.each([
    { name: "text", change: { text: "Something the panel never showed" } },
    {
      name: "post",
      change: { address: "https://www.linkedin.com/feed/update/urn:li:activity:7399999999999999" },
    },
  ])("isn't posted when the $name isn't the one shown any more", async ({ change }) => {
    await connect();
    const lead = await seedCommentLead();
    const response = await web(
      member,
      "POST",
      `/organizations/${lead.organizationId}/leads/${lead.id}/messages/reply/send`,
      seen(null, change),
    );

    expect(response.status).toBe(httpStatus.CONFLICT);
    expect(ErrorResponseSchema.parse(await response.json()).message).toBe(errors.MESSAGE_CHANGED);
    expect(postCalls()).toEqual([]);
  });

  it("isn't posted after someone marked the reply as sent by hand", async () => {
    await connect();
    const lead = await seedCommentLead();
    await web(member, "PUT", `/organizations/${lead.organizationId}/leads/${lead.id}/sent`, {
      channel: "reply",
      text: TEXT,
    });

    await expect(press(lead)).resolves.toMatchObject({ message: undefined });
    expect(postCalls()).toEqual([]);
  });
});

describe("a comment pressed twice (integration)", () => {
  it("is posted once for many presses at the same moment, in many tabs", async () => {
    await connect();
    await connect(organization.owner);
    const lead = await seedCommentLead();
    const users = [member, organization.owner, member, member, organization.owner, member];

    const answers = await Promise.all(users.map(async (user) => press(lead, seen(), user)));

    expect(answers.map(({ status }) => status)).toEqual(users.map(() => httpStatus.OK));
    expect(commentCalls()).toHaveLength(1);
    expect(unipile.posts.comments).toHaveLength(1);
    await expect(timesContacted(lead.id)).resolves.toBe(1);
  });

  it("isn't posted again for a repeat of an older press", async () => {
    await connect();
    const lead = await seedCommentLead();
    await press(lead);

    await expect(press(lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(press(lead, seen(await pressedId(lead)))).resolves.toMatchObject({
      message: { state: "sent" },
    });
    expect(commentCalls()).toHaveLength(1);
  });
});

describe("a comment whose result is unknown (integration)", () => {
  it.each([
    { name: "a server error", lose: async () => errorAnswer(BUSY) },
    {
      name: "a timeout",
      lose: async () => Promise.reject(new DOMException("Timed out", "TimeoutError")),
    },
    {
      name: "an answer that LinkedIn is busy",
      lose: async () =>
        errorAnswer({
          status: httpStatus.TOO_MANY_REQUESTS,
          type: "provider/too_many_requests",
        }),
    },
    { name: "a page instead of an answer", lose: async () => new Response("<html></html>") },
    {
      name: "an answer that isn't a 201",
      lose: async () => Response.json({ object: "Comment", id: "comment_1" }),
    },
  ])("is unconfirmed after $name, and sent once it is found", async ({ lose }) => {
    await connect();
    const lead = await seedCommentLead();
    unipile.posts.loseNextAnswer(lose);

    const { message } = await press(lead);
    expect(message).toMatchObject({ canCheck: true, failure: null, state: "unconfirmed" });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(press(lead, seen(message?.pressId))).resolves.toMatchObject({
      message: { state: "unconfirmed" },
    });

    await lookLater(lead, 1);
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    await expect(timesContacted(lead.id)).resolves.toBe(1);
    expect(commentCalls()).toHaveLength(1);
  });

  it("asks for the newest comments of that post, uncached", async () => {
    await connect();
    const lead = await pressWithoutAnswer();
    await lookLater(lead, 1);

    const list = postCalls().at(-1);
    const { pathname, searchParams } = new URL(list?.url ?? "");
    expect(pathname).toMatch(new RegExp(`/posts/${post.id}/comments$`, "u"));
    expect(searchParams.get("sort_by")).toBe("MOST_RECENT");
    expect(list?.headers.get("cache-control")).toBe("no-cache");
  });

  it.each([
    { name: "someone else's with the same text", change: { authorId: "user_other" } },
    { name: "one under another post", change: { postId: "post_other" } },
  ])("isn't taken for $name", async ({ change }) => {
    await connect();
    const lead = await pressWithoutAnswer();
    Object.assign(unipile.posts.comments[0] ?? {}, change);
    await lookLater(lead, 1);
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "unconfirmed" },
    });
    await lookLater(lead, 15);

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "not_found" },
    });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
  });

  it("is found when LinkedIn shortened the link in it", async () => {
    await connect();
    const text = "We wrote down what worked: https://acme.example/blog/late-invoices-what-worked";
    const lead = await seedCommentLead({ text });
    loseNextAnswer();
    await press(lead, seen(null, { text }));
    Object.assign(unipile.posts.comments[0] ?? {}, {
      text: "We wrote down what worked: https://lnkd.in/dA1b2C3",
    });
    await lookLater(lead, 1);

    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    expect(commentCalls()).toHaveLength(1);
  });

  it.each([
    {
      name: "the member wrote something under the post since",
      prepare: () => Object.assign(unipile.posts.comments[0] ?? {}, { text: "Congratulations!" }),
    },
    {
      name: "more came since than Huglead reads",
      prepare: () => {
        for (let index = 0; index < 120; index += 1) {
          unipile.posts.addComment({ authorId: "user_other", postId: post.id, text: "+1" });
        }
      },
    },
  ])("is never posted again while $name", async ({ prepare }) => {
    await connect();
    const lead = await pressWithoutAnswer();
    unipile.failNextWith({
      status: httpStatus.UNAUTHORIZED,
      type: "provider/invalid_authorization",
    });
    await lookLater(lead, 15);
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    prepare();

    const { message } = await check(lead);
    expect(message).toMatchObject({ canCheck: true, state: "unchecked" });
    await press(lead, seen(message?.pressId));
    expect(commentCalls()).toHaveLength(1);
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
  });

  it("isn't taken for the same comment to another lead", async () => {
    await connect();
    await press(await seedCommentLead());
    const lead = await pressWithoutAnswer();
    unipile.posts.comments.splice(1);

    await lookLater(lead, 15);

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "not_found" },
    });
  });

  it.each([
    { name: "Unipile doesn't answer", failure: BUSY },
    {
      name: "LinkedIn was signed out",
      failure: { status: httpStatus.UNAUTHORIZED, type: "provider/invalid_authorization" } as const,
    },
  ])("offers only another check when $name", async ({ failure }) => {
    await connect();
    const lead = await pressWithoutAnswer();
    unipile.failNextWith(failure);
    await lookLater(lead, 15);

    const { message } = await conversation(member, lead);
    expect(message).toMatchObject({ canCheck: true, state: "unchecked" });
    await expect(press(lead, seen(message?.pressId))).resolves.toMatchObject({
      message: { state: "unchecked" },
    });
    expect(commentCalls()).toHaveLength(1);

    await expect(check(lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    expect(commentCalls()).toHaveLength(1);
  });

  it("isn't checked when only the email's check is asked for", async () => {
    await connect();
    const lead = await pressWithoutAnswer();
    unipile.failNextWith(BUSY);
    await lookLater(lead, 15);

    await expect(client.check(member, lead, "email")).resolves.toMatchObject({
      message: { state: "unchecked" },
    });
  });

  it("is looked for again before it is posted again, and stays one when it turned up", async () => {
    await connect();
    const lead = await pressWithoutAnswer();
    const kept = unipile.posts.comments.splice(0);
    await lookLater(lead, 15);
    unipile.posts.comments.push(...kept);

    await expect(press(lead, seen(await pressedId(lead)))).resolves.toMatchObject({
      message: { state: "sent" },
    });
    expect(commentCalls()).toHaveLength(1);
  });

  it("is posted once more for one of two tabs, and never by another member", async () => {
    await connect();
    await connect(organization.owner);
    const lead = await pressNotFound();
    const body = seen(await pressedId(lead));

    await expect(press(lead, body, organization.owner)).resolves.toMatchObject({
      message: { canCheck: false, state: "not_found" },
    });
    expect(commentCalls()).toHaveLength(1);

    await Promise.all([1, 2].map(async () => press(lead, body)));
    expect(unipile.posts.comments).toHaveLength(1);
    expect(commentCalls()).toHaveLength(2);
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it("isn't posted again when only the list of comments is gone, not the post", async () => {
    await connect();
    const lead = await pressWithoutAnswer();
    unipile.posts.withHiddenComments.add(post);
    await lookLater(lead, 15);

    const { message } = await press(lead, seen(await pressedId(lead)));
    expect(message).toMatchObject({ canCheck: true, state: "unchecked" });
    expect(commentCalls()).toHaveLength(1);
  });

  it("can only be checked again while LinkedIn says that the post is gone", async () => {
    await connect();
    const lead = await pressWithoutAnswer();
    unipile.posts.remove(POST_ID);
    await lookLater(lead, 15);
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { canCheck: true, state: "unchecked" },
    });

    await expect(press(lead, seen(await pressedId(lead)))).resolves.toMatchObject({
      message: { state: "unchecked" },
    });
    expect(commentCalls()).toHaveLength(1);
  });
});

describe("another post after a comment whose result is unknown (integration)", () => {
  const OTHER_ID = "activity:7399999999999999999";
  const OTHER_URL = `https://www.linkedin.com/feed/update/urn:li:${OTHER_ID}`;

  let accountId: string;
  let other: typeof post;

  async function pressAt(lead: LeadWithContext, address: string, user = member) {
    await prisma.signal.update({ where: { id: lead.topSignalId ?? "" }, data: { url: address } });
    return press(lead, seen(await pressedId(lead), { address }), user);
  }

  async function lostOnGonePost(): Promise<LeadWithContext> {
    const lead = await pressWithoutAnswer();
    unipile.posts.remove(POST_ID);
    await lookLater(lead, 15);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    return lead;
  }

  async function lostOnHiddenComments(): Promise<LeadWithContext> {
    const lead = await pressWithoutAnswer();
    unipile.posts.withHiddenComments.add(post);
    await lookLater(lead, 15);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    return lead;
  }

  async function refusedElsewhere(lead: LeadWithContext): Promise<void> {
    unipile.posts.refuseNextComment(REFUSED);
    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
      message: { failure: "refused", sendTo: OTHER_URL, state: "not_found" },
    });
  }

  beforeEach(async () => {
    other = unipile.posts.publish(OTHER_ID);
    accountId = await connect();
  });

  it("gets the comment when the first post is gone", async () => {
    const lead = await lostOnGonePost();

    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
      message: { failure: null, sendTo: OTHER_URL, state: "sent" },
    });
    expect(unipile.posts.comments.filter(({ postId }) => postId === other.id)).toHaveLength(1);
    await expect(storedMessage(lead.id, "reply")).resolves.toMatchObject({
      lostPresses: [{ sendTo: POST_URL, since: new Date("2026-12-28T12:00:00.000Z"), text: TEXT }],
    });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    await expect(timesContacted(lead.id)).resolves.toBe(1);
  });

  it("gets it when the queue lost every look for the first one too", async () => {
    const lead = await pressWithoutAnswer();
    unipile.posts.remove(POST_ID);
    vi.setSystemTime(Date.now() + time.THIRTY_MINUTES);

    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(storedMessage(lead.id, "reply")).resolves.toMatchObject({
      lostPresses: [{ sendTo: POST_URL, since: new Date("2026-12-28T12:00:00.000Z") }],
    });
  });

  it("gets nothing while the first one may still arrive", async () => {
    const lead = await pressWithoutAnswer();

    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
      message: { sendTo: POST_URL, state: "unconfirmed" },
    });
    expect(commentCalls()).toHaveLength(1);
  });

  it("gets one of two presses at the same moment", async () => {
    const lead = await lostOnGonePost();
    await Promise.all([1, 2].map(async () => pressAt(lead, OTHER_URL)));

    expect(unipile.posts.comments.filter(({ postId }) => postId === other.id)).toHaveLength(1);
  });

  it("can be tried again there after it was refused", async () => {
    const lead = await lostOnGonePost();
    await refusedElsewhere(lead);

    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({ message: { state: "sent" } });
  });

  it("is looked for there alone when nobody knows about that one either", async () => {
    const lead = await lostOnGonePost();
    unipile.posts.comments.length = 0;
    loseNextAnswer();
    await pressAt(lead, OTHER_URL);
    unipile.posts.comments.length = 0;
    await lookLater(lead, 1);
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "unconfirmed" },
    });
    await lookLater(lead, 15);

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { sendTo: OTHER_URL, state: "not_found" },
    });
    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({ message: { state: "sent" } });
    expect(unipile.posts.comments).toHaveLength(1);
  });

  it("gets nothing when the first one is found after all", async () => {
    const lead = await lostOnHiddenComments();
    unipile.posts.withHiddenComments.clear();

    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
      message: { sendTo: POST_URL, state: "sent" },
    });
    expect(commentCalls()).toHaveLength(1);
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it("isn't another one when only its address is written differently", async () => {
    const lead = await lostOnHiddenComments();
    const address = `https://www.linkedin.com/feed/update/urn:li:${POST_ID}`;

    await expect(pressAt(lead, address)).resolves.toMatchObject({
      message: { canCheck: true, sendTo: POST_URL, state: "unchecked" },
    });
    expect(commentCalls()).toHaveLength(1);
  });

  it("isn't one that was pressed before and is still unclear, which can be checked", async () => {
    const lead = await lostOnHiddenComments();
    await refusedElsewhere(lead);
    const calls = commentCalls().length;

    await expect(pressAt(lead, POST_URL)).resolves.toMatchObject({
      message: { canCheck: true, failure: null, sendTo: POST_URL, state: "unchecked" },
    });
    unipile.posts.withHiddenComments.clear();
    await expect(check(lead)).resolves.toMatchObject({
      message: { sendTo: POST_URL, state: "sent" },
    });
    expect(commentCalls()).toHaveLength(calls);
  });

  it("can be the first one again after the member was told that the comment isn't there", async () => {
    const lead = await lostOnHiddenComments();
    await refusedElsewhere(lead);
    unipile.posts.withHiddenComments.clear();
    unipile.posts.comments.length = 0;
    const calls = commentCalls().length;

    await expect(pressAt(lead, POST_URL)).resolves.toMatchObject({
      message: { canCheck: true, failure: null, sendTo: POST_URL, state: "not_found" },
    });
    expect(commentCalls()).toHaveLength(calls);

    await expect(pressAt(lead, POST_URL)).resolves.toMatchObject({
      message: { sendTo: POST_URL, state: "sent" },
    });
    expect(unipile.posts.comments).toMatchObject([{ postId: post.id }]);
  });

  it("gets nothing when another tab went on in between", async () => {
    const lead = await lostOnHiddenComments();
    await refusedElsewhere(lead);
    const calls = postCalls().length;
    vi.spyOn(repositories.leadMessage, "bringBack").mockResolvedValueOnce(false);

    await pressAt(lead, POST_URL);
    expect(postCalls()).toHaveLength(calls);
  });

  it("gets nothing from someone who can't look for the first one", async () => {
    await connect(organization.owner);
    const lead = await lostOnGonePost();
    const calls = commentCalls().length;

    await expect(pressAt(lead, OTHER_URL, organization.owner)).resolves.toMatchObject({
      message: { canCheck: false, sendTo: POST_URL, state: "unchecked" },
    });

    const listed = await accounts.accounts(member, organization);
    const linkedin = listed.find(({ kind }) => kind === "linkedin");
    await accounts.disconnect(member, organization, linkedin?.id ?? "");
    await settleBackgroundWork();
    vi.setSystemTime(Date.now() + time.ONE_SECOND);
    await connect();

    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
      message: { canCheck: false, state: "unchecked" },
    });
    expect(commentCalls()).toHaveLength(calls);
  });

  it("gets it from the same LinkedIn after it was disconnected and connected again", async () => {
    const lead = await lostOnGonePost();
    await accounts.connectAgain(unipile, member, organization, accountId);

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { canCheck: true, state: "unchecked" },
    });
    await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
      message: { sendTo: OTHER_URL, state: "sent" },
    });
    expect(unipile.posts.comments.filter(({ postId }) => postId === other.id)).toHaveLength(1);
  });

  it("gets nothing when that LinkedIn, connected again, finds the first one", async () => {
    const lead = await pressWithoutAnswer();
    await accounts.connectAgain(unipile, member, organization, accountId);
    vi.setSystemTime(Date.now() + time.THIRTY_MINUTES);

    await expect(check(lead)).resolves.toMatchObject({
      message: { sendTo: POST_URL, state: "sent" },
    });
    await pressAt(lead, OTHER_URL);
    expect(commentCalls()).toHaveLength(1);
  });

  describe("that may be the same one under another number", () => {
    const SAME_ID = "ugcPost:7387654321098765432";
    const SAME_URL = `https://www.linkedin.com/feed/update/urn:li:${SAME_ID}`;

    it("gets nothing when the first one is found there", async () => {
      const lead = await pressWithoutAnswer();
      unipile.posts.nameAlso(post, SAME_ID);
      unipile.posts.remove(POST_ID);
      await lookLater(lead, 15);
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);

      await expect(pressAt(lead, SAME_URL)).resolves.toMatchObject({
        message: { failure: null, sendTo: SAME_URL, state: "sent" },
      });
      expect(commentCalls()).toHaveLength(1);
      await expect(leadState(lead.id)).resolves.toEqual(SENT);
      await expect(timesContacted(lead.id)).resolves.toBe(1);
      await expect(storedMessage(lead.id, "reply")).resolves.toMatchObject({
        lostPresses: [],
        unipileMessageId: unipile.posts.comments[0]?.id,
      });
    });

    it("gives its place in the daily limit back when nothing was posted", async () => {
      const lead = await pressWithoutAnswer();
      unipile.posts.nameAlso(post, SAME_ID);
      unipile.posts.remove(POST_ID);
      await lookLater(lead, 15);
      await pressAt(lead, SAME_URL);
      const { user_id: userId } = unipile.accountOf(accountId);

      await expect(readClaim(`sending:reply:${userId}:1`)).resolves.not.toBeNull();
      await expect(readClaim(`sending:reply:${userId}:2`)).resolves.toBeNull();
    });

    it("says why nothing is posted while neither post shows its comments", async () => {
      const lead = await lostOnGonePost();
      unipile.posts.withHiddenComments.add(other);
      const calls = commentCalls().length;

      await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
        message: { canCheck: true, failure: "unavailable", sendTo: OTHER_URL, state: "not_found" },
      });
      expect(commentCalls()).toHaveLength(calls);
      await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

      unipile.posts.withHiddenComments.clear();
      await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
        message: { failure: null, sendTo: OTHER_URL, state: "sent" },
      });
      expect(commentCalls()).toHaveLength(calls + 1);
    });

    it("gets the comment when only the first post tells that it isn't there", async () => {
      const lead = await lostOnHiddenComments();
      unipile.posts.withHiddenComments.clear();
      unipile.posts.withHiddenComments.add(other);
      unipile.posts.comments.length = 0;

      await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
        message: { sendTo: OTHER_URL, state: "sent" },
      });
      expect(unipile.posts.comments).toMatchObject([{ postId: other.id }]);
    });

    it("gets nothing when only the first post tells that it is there", async () => {
      const lead = await lostOnHiddenComments();
      unipile.posts.withHiddenComments.clear();
      unipile.posts.withHiddenComments.add(other);
      const calls = commentCalls().length;
      unipile.failNextWith(BUSY);

      await expect(pressAt(lead, OTHER_URL)).resolves.toMatchObject({
        message: { sendTo: POST_URL, state: "sent" },
      });
      expect(commentCalls()).toHaveLength(calls);
    });
  });
});

describe("who can post a comment (integration)", () => {
  it("nobody without a LinkedIn of their own", async () => {
    await accounts.connect(unipile, member, organization, "email");
    await connect(organization.owner);
    const lead = await seedCommentLead();

    await expect(press(lead)).resolves.toEqual({ message: undefined, status: httpStatus.OK });
    expect(postCalls()).toEqual([]);
  });

  it("nobody whose LinkedIn was signed out, until they log in again", async () => {
    const accountId = await connect();
    const lead = await seedCommentLead();
    Object.assign(unipile.accounts.get(accountId) ?? {}, { status: "disconnected" });

    const { message } = await press(lead);

    expect(message).toMatchObject({ failure: null, state: "failed", text: TEXT });
    expect(commentCalls()).toEqual([]);
    await expect(linkedinState()).resolves.toBe("signed_out");
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

    await accounts.receive(unipile.logIn(await accounts.link(member, organization, "linkedin")));
    await expect(press(lead, seen(message?.pressId))).resolves.toMatchObject({
      message: { state: "sent" },
    });
  });

  it("nobody while the feature is off, or for a lead of another organization", async () => {
    await connect();
    const lead = await seedCommentLead();
    const { id } = await seedEmailLead(await seedPaidOrganization());
    await expect(press({ ...lead, id })).resolves.toMatchObject({ status: httpStatus.NOT_FOUND });
    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = undefined;

    await expect(press(lead)).resolves.toMatchObject({ status: httpStatus.NOT_FOUND });
    await expect(check(lead)).resolves.toMatchObject({ status: httpStatus.NOT_FOUND });
    expect(postCalls()).toEqual([]);
  });
});

describe("the daily limit of a LinkedIn (integration)", () => {
  it("lets 20 comments out in 24 hours, without counting one that was refused", async () => {
    await connect();
    const refused = await seedCommentLead();
    unipile.posts.refuseNextComment(REFUSED);
    await press(refused);
    const leads = [];

    for (let index = 0; index < 21; index += 1) {
      leads.push(await seedCommentLead());
    }

    const answers = await Promise.all(leads.map(async (lead) => press(lead)));
    const over = answers.filter(({ message }) => message?.state === "failed");

    expect(unipile.posts.comments).toHaveLength(20);
    expect(over).toHaveLength(1);
    expect(over[0]?.message).toMatchObject({ failure: "limit_reached" });
    const again = async () => press(refused, seen(await pressedId(refused)));
    await expect(again()).resolves.toMatchObject({ message: { failure: "limit_reached" } });

    vi.setSystemTime(Date.now() + time.ONE_DAY + time.ONE_MINUTE);
    await expect(again()).resolves.toMatchObject({ message: { state: "sent" } });
  }, 60_000);

  it("is counted apart from the emails", async () => {
    await connect();
    await press(await seedCommentLead());
    const account = await prisma.sendingAccount.findFirstOrThrow({ where: { userId: member.id } });
    const { providerUserId } = account;

    await expect(readClaim(`sending:reply:${providerUserId ?? ""}:1`)).resolves.not.toBeNull();
    await expect(readClaim(`sending:email:${providerUserId ?? ""}:1`)).resolves.toBeNull();
  });
});

describe("one press leads to at most one comment (integration)", () => {
  const STEPS = [
    "check",
    "close",
    "cron",
    "jobs",
    "press",
    "press, lost",
    "press, refused",
    "repeat",
    "wait",
  ] as const;

  async function runStep(step: Exclude<(typeof STEPS)[number], `press${string}` | "repeat">) {
    switch (step) {
      case "check":
        break;
      case "close":
        post.takesComments = !post.takesComments;
        break;
      case "cron":
        await Promise.allSettled([runCron(cronExpressions.everyFiveMinutes)]);
        break;
      case "jobs":
        await deliverJobs(sentJobs.splice(0));
        break;
      case "wait":
        vi.setSystemTime(Date.now() + time.THIRTY_MINUTES);
        break;
    }
  }

  it("whatever happens in between, only on that post, and no job or cron ever posts", async () => {
    await connect();
    const other = unipile.posts.publish("activity:7399999999999999999");
    const runs = fc.array(fc.constantFrom(...STEPS), { maxLength: 12, minLength: 2 });

    await fc.assert(
      fc.asyncProperty(runs, async (run) => {
        vi.setSystemTime(Date.now() + time.ONE_DAY);
        const lead = await seedCommentLead();
        const callsAfter = new Map<string | null, number>();
        sentJobs.length = 0;
        unipile.posts.comments.length = 0;
        post.takesComments = true;
        let body = seen();

        for (const step of run) {
          const before = commentCalls().length;

          if (step === "check") {
            await check(lead);
          } else if (step === "repeat") {
            await press(lead, body);
          } else if (step === "press" || step === "press, lost" || step === "press, refused") {
            const { message } = await conversation(member, lead);
            body = seen(message?.pressId);

            if (step === "press, lost") {
              loseNextAnswer();
            } else if (step === "press, refused") {
              unipile.posts.refuseNextComment(REFUSED);
            }

            await Promise.all([press(lead, body), press(lead, body)]);
          } else {
            await runStep(step);
          }

          const calls = commentCalls().length - before;

          if (step === "repeat" || step.startsWith("press")) {
            callsAfter.set(body.after, (callsAfter.get(body.after) ?? 0) + calls);
            expect(callsAfter.get(body.after)).toBeLessThanOrEqual(1);
          } else {
            expect(calls).toBe(0);
          }
        }

        expect(unipile.posts.comments.every(({ text }) => text === TEXT)).toBe(true);
        expect(unipile.posts.comments.some(({ postId }) => postId === other.id)).toBe(false);
      }),
      { numRuns: 15 },
    );
  }, 180_000);
});
