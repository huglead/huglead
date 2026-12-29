import type { PrismaClient } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { disconnectApps, type ConnectionFilter } from "../src/index.js";
import {
  allowAssistant,
  answerConsent,
  askToConnect,
  Browser,
  connectAssistant,
  createAuthHarness,
  newVerifier,
  PASSWORD,
  redeemCode,
  refreshAssistant,
  registerAssistant,
  uniqueEmail,
  type Assistant,
  type AuthHarness,
} from "./support/auth-harness.js";
import { openScratchDatabase, type ScratchDatabase } from "./support/scratch-d1.js";

const PEOPLE = ["ann", "ben", "cat"] as const;
const APPS = ["claude", "chatgpt", "other"] as const;
const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");
const FAR_AHEAD = new Date("2100-01-01T00:00:00.000Z");

const AccessTokenSchema = z.object({ access_token: z.string() });
const OauthErrorSchema = z.object({ error: z.string() });

interface Pair {
  app: string;
  person: string;
}

interface SeededConnection extends Pair {
  accessTokens: number;
  consents: number;
  refreshTokens: number;
}

interface ConnectedPerson {
  assistant: Assistant;
  auth: AuthHarness;
  browser: Browser;
  connection: ConnectionFilter;
}

let database: ScratchDatabase;
let prisma: PrismaClient;

beforeAll(async () => {
  database = await openScratchDatabase();
  prisma = database.prisma;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await prisma.oauthClient.deleteMany({});
  await prisma.user.deleteMany({});
});

afterAll(async () => {
  await database.dispose();
});

function rowIdOf(app: string): string {
  return `row_${app}`;
}

function filterFor(person: string, app: string | null): ConnectionFilter {
  return app === null ? { userId: person } : { client: { id: rowIdOf(app) }, userId: person };
}

function rowsOf<T>(pair: Pair, kind: string, count: number, row: T) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${kind}_${pair.person}_${pair.app}_${index}`,
    clientId: pair.app,
    userId: pair.person,
    scopes: "[]",
    createdAt: LONG_AGO,
    ...row,
  }));
}

function tokensOf(pair: Pair, kind: string, count: number) {
  return rowsOf(pair, kind, count, { expiresAt: FAR_AHEAD }).map((row) => ({
    ...row,
    token: row.id,
  }));
}

async function seedPeopleAndApps(): Promise<void> {
  await prisma.user.createMany({
    data: PEOPLE.map((id) => ({ id, name: id, email: `${id}@example.com` })),
  });
  await prisma.oauthClient.createMany({
    data: APPS.map((app) => ({ id: rowIdOf(app), clientId: app, redirectUris: "[]" })),
  });
}

async function seedConnections(connections: readonly SeededConnection[]): Promise<void> {
  await Promise.all([
    prisma.oauthAccessToken.deleteMany({}),
    prisma.oauthRefreshToken.deleteMany({}),
    prisma.oauthConsent.deleteMany({}),
    prisma.oauthClient.updateMany({ data: { updatedAt: LONG_AGO } }),
  ]);

  await Promise.all(
    connections.flatMap(({ accessTokens, consents, refreshTokens, ...pair }) => [
      prisma.oauthConsent.createMany({
        data: rowsOf(pair, "consent", consents, { updatedAt: LONG_AGO }),
      }),
      prisma.oauthRefreshToken.createMany({ data: tokensOf(pair, "refresh", refreshTokens) }),
      prisma.oauthAccessToken.createMany({ data: tokensOf(pair, "access", accessTokens) }),
    ]),
  );
}

async function storedConnections() {
  const orderBy = { id: "asc" } as const;
  const rows = await Promise.all([
    prisma.oauthConsent.findMany({ orderBy }),
    prisma.oauthRefreshToken.findMany({ orderBy }),
    prisma.oauthAccessToken.findMany({ orderBy }),
  ]);

  return rows.flat();
}

async function appsUsedSince(date: Date): Promise<string[]> {
  const clients = await prisma.oauthClient.findMany({ where: { updatedAt: { gt: date } } });

  return clients.map(({ clientId }) => clientId).toSorted();
}

async function signedUpBrowser({ auth }: AuthHarness): Promise<Browser> {
  const browser = new Browser(auth);
  const email = uniqueEmail("connected");
  await browser.post("/sign-up/email", { email, name: "Connected", password: PASSWORD });

  return browser;
}

async function newestConnection(): Promise<ConnectionFilter> {
  const { client, userId } = await prisma.oauthConsent.findFirstOrThrow({
    orderBy: { createdAt: "desc" },
    include: { client: true },
  });

  return { client: { id: client.id }, userId: z.string().parse(userId) };
}

async function connectedPerson(): Promise<ConnectedPerson> {
  const auth = createAuthHarness(prisma, { e2e: true });
  const browser = await signedUpBrowser(auth);
  const assistant = await connectAssistant(auth, browser);

  return { assistant, auth, browser, connection: await newestConnection() };
}

async function expectInvalidGrant(res: Response): Promise<void> {
  expect(res.status).toBe(httpStatus.BAD_REQUEST);
  expect(OauthErrorSchema.parse(await res.json()).error).toBe("invalid_grant");
}

async function expectRefreshRefused({ assistant, auth }: ConnectedPerson): Promise<void> {
  await expectInvalidGrant(await refreshAssistant(auth, assistant));
}

async function failToDeleteTokens(connection: ConnectionFilter): Promise<void> {
  await prisma.$executeRaw`
    CREATE TRIGGER "refuse_token_delete" BEFORE DELETE ON "oauth_refresh_token"
    BEGIN SELECT RAISE(ABORT, 'refused'); END
  `;

  try {
    await expect(disconnectApps(prisma, connection)).rejects.toThrow("refused");
  } finally {
    await prisma.$executeRaw`DROP TRIGGER "refuse_token_delete"`;
  }
}

describe("disconnectApps", () => {
  it(
    "ends exactly the named connections of one person, whatever everybody else connected",
    async () => {
      await seedPeopleAndApps();
      const connection = fc.record({
        accessTokens: fc.nat({ max: 2 }),
        app: fc.constantFrom(...APPS),
        consents: fc.integer({ min: 1, max: 2 }),
        person: fc.constantFrom(...PEOPLE),
        refreshTokens: fc.nat({ max: 2 }),
      });
      const connections = fc.uniqueArray(connection, {
        selector: ({ app, person }) => `${person} ${app}`,
      });
      const app = fc.constantFrom(...APPS, null);

      await fc.assert(
        fc.asyncProperty(
          connections,
          fc.constantFrom(...PEOPLE),
          app,
          async (seeded, person, ended) => {
            const isEnded = (of: Pair) =>
              of.person === person && (ended === null || of.app === ended);
            await seedConnections(seeded);
            const before = await storedConnections();

            await disconnectApps(prisma, filterFor(person, ended));

            expect(await storedConnections()).toEqual(
              before.filter(
                ({ clientId, userId }) => !isEnded({ app: clientId, person: userId ?? "" }),
              ),
            );
            expect(await appsUsedSince(LONG_AGO)).toEqual(
              seeded
                .filter(isEnded)
                .map((of) => of.app)
                .toSorted(),
            );
          },
        ),
        { numRuns: 20 },
      );
    },
    time.ONE_MINUTE,
  );

  it.each(["before", "after"] as const)(
    "leaves an app that refreshes in the same moment without a token, landing just %s the new one is stored",
    async (moment) => {
      const person = await connectedPerson();
      const { adapter } = await person.auth.auth.$context;
      const create = adapter.create;
      vi.spyOn(adapter, "create").mockImplementationOnce(async (row) => {
        if (moment === "before") {
          await disconnectApps(prisma, person.connection);
          return create(row);
        }

        const created = await create(row);
        await disconnectApps(prisma, person.connection);
        return created;
      });

      await expectRefreshRefused(person);

      expect(await storedConnections()).toEqual([]);
    },
  );

  it("ends the access first when it fails half-way, and deletes the tokens on the next try", async () => {
    const person = await connectedPerson();
    await failToDeleteTokens(person.connection);

    expect(await prisma.oauthConsent.count()).toBe(0);
    expect(await prisma.oauthRefreshToken.count()).toBe(1);

    await disconnectApps(prisma, person.connection);

    expect(await storedConnections()).toEqual([]);
    await expectRefreshRefused(person);
  });

  it("keeps a token it failed to delete refused after the person allows the app again", async () => {
    const person = await connectedPerson();
    const { clientId } = person.assistant;
    await prisma.oauthRefreshToken.updateMany({ data: { createdAt: LONG_AGO } });
    await failToDeleteTokens(person.connection);

    const consentPage = await askToConnect(person.browser, clientId, newVerifier());
    await answerConsent(person.browser, consentPage, true);
    expect(await prisma.oauthConsent.count()).toBe(1);

    await expectRefreshRefused(person);
    await expectRefreshRefused(person);
  });

  it.each(["another app of the same person", "the same app of another person"])(
    "refuses a code from before the disconnect that is sent along with an older token of %s, and leaves that connection alone",
    async (connected) => {
      const { assistant, auth, browser } = await connectedPerson();
      await prisma.oauthConsent.updateMany({ data: { createdAt: LONG_AGO } });
      await prisma.oauthRefreshToken.updateMany({ data: { createdAt: LONG_AGO } });
      const kept = await storedConnections();
      const allowed =
        connected === "another app of the same person"
          ? await allowAssistant(browser, await registerAssistant(auth))
          : await allowAssistant(await signedUpBrowser(auth), assistant.clientId);
      await disconnectApps(prisma, await newestConnection());
      expect(await storedConnections()).toEqual(kept);

      const redeemed = await redeemCode(auth, allowed, { refresh_token: assistant.refreshToken });

      await expectInvalidGrant(redeemed);
      expect(await storedConnections()).toEqual(kept);
    },
  );

  it("ends what the app reads at userinfo with the token it still holds", async () => {
    const { assistant, auth, connection } = await connectedPerson();
    const refreshed = await refreshAssistant(auth, assistant);
    const { access_token: token } = AccessTokenSchema.parse(await refreshed.json());
    const readUserInfo = () =>
      new Browser(auth.auth).get("/oauth2/userinfo", { authorization: `Bearer ${token}` });
    expect((await readUserInfo()).status).toBe(httpStatus.OK);

    await disconnectApps(prisma, connection);

    const refused = await readUserInfo();
    expect(refused.status).toBe(httpStatus.UNAUTHORIZED);
    expect(OauthErrorSchema.parse(await refused.json()).error).toBe("invalid_token");
  });
});
