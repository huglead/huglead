import { describe, expect, it } from "vitest";
import { ContentSettingsRepository } from "../../src/repositories/content-settings.repository.js";
import { seedOrganization, seedPost, seedStory } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-06-01T07:00:00.000Z");
const LATER = new Date("2026-06-01T08:00:00.000Z");
const NEVER = { newsFetchedAt: null, newsRequestedAt: null };
const REQUEST = { organizationId: "t_1", requestedAt: NOW };

function settings(): ContentSettingsRepository {
  return new ContentSettingsRepository(d1.client);
}

describe("ContentSettingsRepository on D1", () => {
  it("lets one of two visits request the news, on the first day and later", async () => {
    await seedOrganization(d1.client, "t_1");
    await expect(settings().findByOrganizationId("t_1")).resolves.toBeNull();

    await expect(settings().requestNews(REQUEST, NEVER)).resolves.toBe(true);
    await expect(settings().requestNews(REQUEST, NEVER)).resolves.toBe(false);
    await settings().finishNews(REQUEST, NOW);

    const seen = { newsFetchedAt: NOW, newsRequestedAt: null };
    const next = { organizationId: "t_1", requestedAt: LATER };
    await expect(settings().requestNews(next, NEVER)).resolves.toBe(false);
    await expect(settings().requestNews(next, seen)).resolves.toBe(true);
    await expect(settings().requestNews(next, seen)).resolves.toBe(false);
    await expect(settings().findByOrganizationId("t_1")).resolves.toEqual({
      organizationId: "t_1",
      isOn: true,
      newsRequestedAt: LATER,
      newsFetchedAt: NOW,
      newsFailedAt: null,
    });
  });

  it("requests nothing while the switch is off", async () => {
    await seedOrganization(d1.client, "t_1");
    await d1.client.contentSettings.create({ data: { organizationId: "t_1", isOn: false } });

    await expect(settings().requestNews(REQUEST, NEVER)).resolves.toBe(false);
  });

  it("switches free content off and on, also before there is a row", async () => {
    await seedOrganization(d1.client, "t_1");

    await settings().setOn({ isOn: false, organizationId: "t_1" });
    await expect(settings().findByOrganizationId("t_1")).resolves.toMatchObject({ isOn: false });

    await d1.client.contentSettings.updateMany({ data: { newsFetchedAt: NOW } });
    await settings().setOn({ isOn: true, organizationId: "t_1" });
    await expect(settings().findByOrganizationId("t_1")).resolves.toMatchObject({
      isOn: true,
      newsFetchedAt: NOW,
    });
  });

  it("ends only the request it was given, and a success clears an earlier failure", async () => {
    await seedOrganization(d1.client, "t_1");
    await settings().requestNews(REQUEST, NEVER);

    await settings().failNews({ ...REQUEST, requestedAt: LATER }, LATER);
    await settings().finishNews({ ...REQUEST, requestedAt: LATER }, LATER);
    await expect(settings().findByOrganizationId("t_1")).resolves.toMatchObject({
      newsRequestedAt: NOW,
      newsFetchedAt: null,
      newsFailedAt: null,
    });

    await settings().failNews(REQUEST, LATER);
    await expect(settings().findByOrganizationId("t_1")).resolves.toMatchObject({
      ...NEVER,
      newsFailedAt: LATER,
    });

    await settings().requestNews(REQUEST, NEVER);
    await settings().finishNews(REQUEST, LATER);
    await expect(settings().findByOrganizationId("t_1")).resolves.toMatchObject({
      newsRequestedAt: null,
      newsFetchedAt: LATER,
      newsFailedAt: null,
    });
  });

  it("deletes the row only of an organization that was deleted before the given time", async () => {
    const rows = { t_live: null, t_old: NOW, t_recent: LATER };

    for (const [organizationId, deletedAt] of Object.entries(rows)) {
      await seedOrganization(d1.client, organizationId, { deletedAt });
      await d1.client.contentSettings.create({ data: { organizationId } });
      await settings().deleteOfDeletedOrganization(organizationId, NOW);
    }

    const left = await d1.client.contentSettings.findMany({ orderBy: { organizationId: "asc" } });
    expect(left.map(({ organizationId }) => organizationId)).toEqual(["t_live", "t_recent"]);
  });

  it("keeps the row of a deleted organization that still has a post", async () => {
    await seedOrganization(d1.client, "t_1", { deletedAt: NOW });
    await seedStory(d1.client, "s_1", "t_1");
    await seedPost(d1.client, "cp_1", { organizationId: "t_1", storyId: "s_1" });
    await d1.client.contentSettings.create({ data: { organizationId: "t_1" } });

    await settings().deleteOfDeletedOrganization("t_1", NOW);
    await expect(d1.client.contentSettings.count()).resolves.toBe(1);
    await d1.client.contentPost.deleteMany();
    await settings().deleteOfDeletedOrganization("t_1", NOW);
    await expect(d1.client.contentSettings.count()).resolves.toBe(0);
  });
});
