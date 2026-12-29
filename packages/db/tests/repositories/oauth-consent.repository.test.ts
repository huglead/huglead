import { describe, expect, it } from "vitest";
import { OauthConsentRepository } from "../../src/repositories/oauth-consent.repository.js";
import { seedUsers } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const AGREED_AT = new Date("2026-05-01T12:00:00.000Z");
const UPDATED_AT = new Date("2026-05-02T12:00:00.000Z");
const JUST_AFTER = new Date("2026-05-01T12:00:00.001Z");

describe("OauthConsentRepository on D1", () => {
  it("finds only what this person agreed to for this assistant before the given time", async () => {
    await seedUsers(d1.client, [{ id: "u_1" }, { id: "u_2" }]);
    await d1.client.oauthClient.createMany({
      data: ["c_1", "c_2"].map((id) => ({ id, clientId: id, redirectUris: "[]" })),
    });
    await d1.client.oauthConsent.create({
      data: {
        id: "consent_1",
        userId: "u_1",
        clientId: "c_1",
        scopes: "[]",
        createdAt: AGREED_AT,
        updatedAt: UPDATED_AT,
      },
    });
    const consents = new OauthConsentRepository(d1.client);

    await expect(consents.existsFromBefore("u_1", "c_1", JUST_AFTER)).resolves.toBe(true);
    await expect(consents.existsFromBefore("u_1", "c_1", AGREED_AT)).resolves.toBe(false);
    await expect(consents.existsFromBefore("u_2", "c_1", JUST_AFTER)).resolves.toBe(false);
    await expect(consents.existsFromBefore("u_1", "c_2", JUST_AFTER)).resolves.toBe(false);
  });

  it("lists each app one person agreed to once, newest first", async () => {
    await seedUsers(d1.client, [{ id: "u_1" }, { id: "u_2" }]);
    await d1.client.oauthClient.createMany({
      data: ["old", "new", "strangers"].map((name) => ({
        id: `row_${name}`,
        clientId: `https://${name}.example/client.json`,
        name,
        redirectUris: "[]",
      })),
    });
    const consent = (id: string, userId: string, app: string, createdAt: Date) => ({
      id,
      userId,
      clientId: `https://${app}.example/client.json`,
      scopes: "[]",
      createdAt,
      updatedAt: UPDATED_AT,
    });
    await d1.client.oauthConsent.createMany({
      data: [
        consent("consent_1", "u_1", "old", AGREED_AT),
        consent("consent_2", "u_1", "new", JUST_AFTER),
        consent("consent_3", "u_1", "new", JUST_AFTER),
        consent("consent_4", "u_2", "strangers", UPDATED_AT),
      ],
    });
    const consents = new OauthConsentRepository(d1.client);

    await expect(consents.listAppsForUser("u_1")).resolves.toEqual([
      { client: { id: "row_new", name: "new" }, createdAt: JUST_AFTER },
      { client: { id: "row_old", name: "old" }, createdAt: AGREED_AT },
    ]);
  });
});
