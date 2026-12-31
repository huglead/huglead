import type { OpenAPIHono } from "@hono/zod-openapi";
import { repositories } from "@huglead/db";
import { contentNetworks, httpStatus, time } from "@huglead/shared/constants";
import type { ContentNetwork } from "@huglead/shared/dtos";
import { env } from "../env.js";
import {
  requireE2eFixtureAccess,
  requireOrganizationIdParam,
  requireUser,
} from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationOwner } from "../middlewares/organization.middleware.js";

const E2E_CONTENT_ROUTE = "/api/e2e/organizations/:organizationId/content";

const STORIES = [
  {
    publisher: "Clinic Times",
    summary: "Practices with an online reminder fill a third more of their empty hours.",
    title: "Small dental clinics lose 14 working days a year to missed appointments",
  },
  {
    publisher: "The Front Desk",
    summary: "Half of the practices asked have had an open position for over three months.",
    title: "Front desks are hard to fill",
  },
] as const;

const DRAFT: Readonly<Record<ContentNetwork, string>> = {
  linkedin: "Fourteen working days a year. That's what missed appointments cost a small clinic.",
  x: "Fourteen working days a year, lost to missed appointments.",
};

async function seedStories(organizationId: string, now: Date): Promise<void> {
  const request = { organizationId, requestedAt: now };
  await repositories.contentSettings.requestNews(request, {
    newsFetchedAt: null,
    newsRequestedAt: null,
  });
  await repositories.newsStory.saveFetched(
    { fetchedAt: now, organizationId },
    STORIES.map((story, index) => ({
      ...story,
      photoPendingUntil: null,
      publishedAt: now,
      url: `https://news.example/${String(index)}`,
      vendorStoryId: `e2e-${String(index)}`,
    })),
  );
  await repositories.contentSettings.finishNews(request, now);
}

async function seedDraft(organizationId: string, createdById: string, now: Date): Promise<void> {
  const stories = await repositories.newsStory.listFetched({ fetchedAt: now, organizationId });

  for (const { id: storyId } of stories.slice(0, 1)) {
    const postId = crypto.randomUUID();
    const run = { networks: contentNetworks, postId, startedAt: now };
    await repositories.contentPost.create({
      id: postId,
      createdAt: now,
      createdById,
      hasStoryLink: false,
      organizationId,
      scheduledAt: now,
      storyId,
    });
    await repositories.contentVersion.startWriting(run, now);
    await Promise.all(
      contentNetworks.map((network) =>
        repositories.contentVersion.finishWriting({ ...run, network }, DRAFT[network]),
      ),
    );
  }
}

export function registerOrganizationContentE2eRoute(app: OpenAPIHono<AppEnv>): void {
  if (!env.E2E) {
    return;
  }

  app.put(E2E_CONTENT_ROUTE, userLimiter(time.ONE_MINUTE, 60), async (c) => {
    const user = requireUser(c);
    requireE2eFixtureAccess(c);

    const organizationId = requireOrganizationIdParam(c);
    await requireOrganizationOwner(c, organizationId);

    const now = new Date();
    await seedStories(organizationId, now);
    await seedDraft(organizationId, user.id, now);

    return c.json({ success: true as const }, httpStatus.OK);
  });
}
