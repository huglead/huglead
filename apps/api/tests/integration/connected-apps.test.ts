import type { OrganizationRole } from "@huglead/db";
import { errors, httpStatus, routes, time } from "@huglead/shared/constants";
import { ConnectedAppListResponseSchema, ErrorResponseSchema } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { mcpTestClient } from "../helpers/mcp-client.js";
import { newVerifier, oauthTestClient, type Person, type Tokens } from "../helpers/oauth-client.js";

const { app } = await import("../../src/app.js");
const { prisma } = await import("@huglead/db");
const { env } = await import("../../src/env.js");

const APPS_PATH = "/api/account/connected-apps";
const TEST_EMAIL_DOMAIN = "@connected-apps.test";
const ORGANIZATION_SLUG = "connected-apps-test";
const UNKNOWN_ID = "never-registered";

const [webOrigin = env.APP_URL] = env.CORS_ORIGIN;
const assistant = oauthTestClient({ app, apiOrigin: env.BASE_URL, webOrigin });
const withoutResource = oauthTestClient({
  app,
  apiOrigin: env.BASE_URL,
  webOrigin,
  namesResource: false,
});
const mcp = mcpTestClient({ app, address: `${env.BASE_URL}/mcp` });

const ClientIdSchema = z.object({ client_id: z.string() });
const OauthErrorSchema = z.object({ error: z.string() });
const UserInfoSchema = z.object({ sub: z.string(), email: z.string(), name: z.string() });

interface RegisteredApp {
  clientId: string;
  id: string;
}

async function newPerson(): Promise<Person> {
  return assistant.signUp(TEST_EMAIL_DOMAIN);
}

async function registerApp(name = "Test Assistant"): Promise<RegisteredApp> {
  const registered = await assistant.register({ client_name: name });
  const { client_id: clientId } = ClientIdSchema.parse(await registered.json());
  const { id } = await prisma.oauthClient.findUniqueOrThrow({ where: { clientId } });

  return { clientId, id };
}

async function requestApps(cookie: string): Promise<Response> {
  return app.request(APPS_PATH, { headers: { cookie } });
}

async function appsOf({ cookie }: Person) {
  const res = await requestApps(cookie);
  expect(res.status).toBe(httpStatus.OK);

  return ConnectedAppListResponseSchema.parse(await res.json()).data;
}

async function disconnect({ cookie }: Person, id: string): Promise<Response> {
  return app.request(`${APPS_PATH}/${id}`, {
    method: "DELETE",
    headers: { cookie, origin: webOrigin },
  });
}

async function readUserInfo(accessToken: string): Promise<Response> {
  return app.request("/api/auth/oauth2/userinfo", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
}

async function mcpStatus({ access_token: token }: Tokens): Promise<number> {
  return (await mcp.listTools({ authorization: `Bearer ${token}` })).status;
}

async function expectUserInfoRefused(accessToken: string): Promise<void> {
  const res = await readUserInfo(accessToken);

  expect(res.status).toBe(httpStatus.UNAUTHORIZED);
  expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  expect(OauthErrorSchema.parse(await res.json()).error).toBe("invalid_token");
}

async function expectWorking(clientId: string, tokens: Tokens): Promise<void> {
  expect(await mcpStatus(tokens)).toBe(httpStatus.OK);
  expect((await readUserInfo(tokens.access_token)).status).toBe(httpStatus.OK);
  expect((await assistant.refresh(clientId, tokens.refresh_token)).status).toBe(httpStatus.OK);
}

async function expectRefused(clientId: string, tokens: Tokens): Promise<void> {
  const refreshed = await assistant.refresh(clientId, tokens.refresh_token);

  expect(await mcpStatus(tokens)).toBe(httpStatus.UNAUTHORIZED);
  await expectUserInfoRefused(tokens.access_token);
  expect(refreshed.status).toBe(httpStatus.BAD_REQUEST);
  expect(OauthErrorSchema.parse(await refreshed.json()).error).toBe("invalid_grant");
}

async function storedConnections() {
  const orderBy = { id: "asc" } as const;

  return Promise.all([
    prisma.oauthConsent.findMany({ orderBy }),
    prisma.oauthRefreshToken.findMany({ orderBy }),
    prisma.oauthClient.findMany({ orderBy }),
  ]);
}

async function organizationOf(
  members: ReadonlyArray<{ role: OrganizationRole; userId: string }>,
): Promise<void> {
  await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: "Connected apps",
      slug: ORGANIZATION_SLUG,
      members: { create: [...members] },
    },
  });
}

function afterOneMinute(): void {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + time.ONE_MINUTE });
}

afterEach(async () => {
  vi.useRealTimers();
  await prisma.organization.deleteMany({ where: { slug: ORGANIZATION_SLUG } });
  await prisma.user.deleteMany({ where: { email: { endsWith: TEST_EMAIL_DOMAIN } } });
  await prisma.oauthClient.deleteMany({});
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/account/connected-apps (integration)", () => {
  it("answers what the person connected, newest first, with cleaned names and nothing else about the app", async () => {
    const person = await newPerson();
    const names = [
      ["Claude", "Claude"],
      ["Claude", "Claude"],
      [`\u202EChat\u200BGPT${"x".repeat(80)}`, `ChatGPT${"x".repeat(53)}`],
      [" \u200B ", null],
    ] as const;
    const connected = [];

    expect(await appsOf(person)).toEqual([]);

    for (const [index, [given, name]] of names.entries()) {
      const { clientId, id } = await registerApp(given);
      const connectedAt = new Date(Date.UTC(2026, 11, 1 + index));
      await assistant.tokensFor(person, { clientId });
      await prisma.oauthConsent.updateMany({
        where: { clientId },
        data: { createdAt: connectedAt },
      });
      connected.unshift({ id, name, connectedAt: connectedAt.toISOString() });
    }

    const res = await requestApps(person.cookie);

    expect(await res.json()).toEqual({ success: true, data: connected });
  });

  it("answers only the person's own apps, also to the owner and an admin of their organization", async () => {
    const [member, owner, admin] = [await newPerson(), await newPerson(), await newPerson()];
    await organizationOf([
      { role: "owner", userId: owner.id },
      { role: "admin", userId: admin.id },
      { role: "member", userId: member.id },
    ]);
    const { clientId, id } = await registerApp();
    await assistant.tokensFor(member, { clientId });

    expect((await appsOf(member)).map((connected) => connected.id)).toEqual([id]);
    expect(await appsOf(owner)).toEqual([]);
    expect(await appsOf(admin)).toEqual([]);
  });
});

describe("DELETE /api/account/connected-apps/{id} (integration)", () => {
  it("ends that app's access at once, and leaves the person's other apps, other people and the session alone", async () => {
    const [person, colleague] = [await newPerson(), await newPerson()];
    const [ended, kept] = [await registerApp("Claude"), await registerApp("ChatGPT")];
    const tokens = await assistant.tokensFor(person, ended);
    const keptTokens = await assistant.tokensFor(person, kept);
    const colleagueTokens = await assistant.tokensFor(colleague, ended);
    expect(await mcpStatus(tokens)).toBe(httpStatus.OK);

    const res = await disconnect(person, ended.id);

    expect(res.status).toBe(httpStatus.OK);
    expect(await res.json()).toEqual({ success: true });
    await expectRefused(ended.clientId, tokens);
    await expectWorking(kept.clientId, keptTokens);
    await expectWorking(ended.clientId, colleagueTokens);
    expect((await appsOf(person)).map(({ id }) => id)).toEqual([kept.id]);
    expect((await appsOf(colleague)).map(({ id }) => id)).toEqual([ended.id]);
  });

  it("makes the app ask again, and keeps its earlier tokens refused after the person allows it", async () => {
    const person = await newPerson();
    const { clientId, id } = await registerApp();
    const before = await assistant.tokensFor(person, { clientId });
    await disconnect(person, id);
    afterOneMinute();
    const { cookie } = person;

    const asked = await assistant.authorize({ clientId, cookie, verifier: newVerifier() });

    expect(asked.headers.get("location")?.startsWith(`${env.APP_URL}${routes.oauthConsent}?`)).toBe(
      true,
    );

    const after = await assistant.tokensFor(person, { clientId });

    await expectRefused(clientId, before);
    await expectWorking(clientId, after);
  });

  it.each<OrganizationRole | "stranger">(["owner", "admin", "member", "stranger"])(
    "answers the %s of an organization the same for a colleague's app and an unknown id, and changes nothing",
    async (role) => {
      const [caller, colleague] = [await newPerson(), await newPerson()];
      await organizationOf([
        { role: role === "owner" ? "member" : "owner", userId: colleague.id },
        ...(role === "stranger" ? [] : [{ role, userId: caller.id }]),
      ]);
      const { clientId, id } = await registerApp();
      await assistant.tokensFor(colleague, { clientId });
      const before = await storedConnections();

      const [foreign, unknown] = [
        await disconnect(caller, id),
        await disconnect(caller, UNKNOWN_ID),
      ];

      expect(foreign.status).toBe(unknown.status);
      expect(await foreign.json()).toEqual(await unknown.json());
      expect(await storedConnections()).toEqual(before);
    },
  );

  it("answers the same for an app that was disconnected already", async () => {
    const person = await newPerson();
    const { clientId, id } = await registerApp();
    await assistant.tokensFor(person, { clientId });

    const [first, second] = [await disconnect(person, id), await disconnect(person, id)];

    expect(first.status).toBe(httpStatus.OK);
    expect(second.status).toBe(httpStatus.OK);
    expect(await second.json()).toEqual(await first.json());
  });

  it("refuses a browser whose session was ended elsewhere while its session cookie is still cached", async () => {
    const person = await newPerson();
    const { clientId, id } = await registerApp();
    await assistant.tokensFor(person, { clientId });
    await prisma.session.deleteMany({ where: { userId: person.id } });
    const before = await storedConnections();

    expect(await appsOf(person), "the cookie should still be cached").toHaveLength(1);
    const res = await disconnect(person, id);

    expect(res.status).toBe(httpStatus.UNAUTHORIZED);
    expect(ErrorResponseSchema.parse(await res.json()).message).toBe(errors.UNAUTHORIZED);
    expect(await storedConnections()).toEqual(before);
  });
});

describe("the name and email an app reads at userinfo (integration)", () => {
  it.each([
    ["a signed token for the MCP address", assistant],
    ["a stored token for no address", withoutResource],
  ])(
    "are given for %s while the consent lasts, and refused once it is gone or newer",
    async (_kind, client) => {
      const person = await newPerson();
      const { clientId } = await registerApp();
      const { access_token: before } = await client.tokensFor(person, { clientId });

      const read = await readUserInfo(before);
      expect(read.status).toBe(httpStatus.OK);
      expect(UserInfoSchema.parse(await read.json()).sub).toBe(person.id);

      await prisma.oauthConsent.deleteMany({ where: { clientId } });
      await expectUserInfoRefused(before);

      afterOneMinute();
      const { access_token: after } = await client.tokensFor(person, { clientId });

      await expectUserInfoRefused(before);
      expect((await readUserInfo(after)).status).toBe(httpStatus.OK);
    },
  );
});
