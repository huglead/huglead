import type { OpenAPIHono } from "@hono/zod-openapi";
import { LeadStepState, repositories } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { RunLeadStepE2eBodySchema, SeedSequenceE2eBodySchema } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { campaignIdsOf, findCampaignOfOrganization } from "../engine/campaign-product.js";
import { paceKeyOf, runStep } from "../engine/sequences/run-step.js";
import { env } from "../env.js";
import { releaseClaim } from "../lib/claims.js";
import {
  requireE2eFixtureAccess,
  requireJsonBody,
  requireOrganizationIdParam,
  requireUser,
} from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationOwner } from "../middlewares/organization.middleware.js";
import { seedLead, type SeededLead } from "./organization-leads-e2e.route.js";

const E2E_SEQUENCE_LEADS_ROUTE = "/api/e2e/organizations/:organizationId/sequence-leads";
const E2E_SEQUENCE_STEP_ROUTE = "/api/e2e/organizations/:organizationId/sequence-step";

const ON_LINKEDIN = {
  posts: "https://www.linkedin.com/posts",
  profiles: "https://www.linkedin.com/in",
  source: "linkedin",
  status: "ready",
} as const;

const SEEDED_LEADS: readonly SeededLead[] = [
  {
    ...ON_LINKEDIN,
    message: "Hi Dana, saw you asked about double bookings. Worth a look?",
    name: "Dana Whitlock",
    score: 90,
    text: "Third double booking this week. What do you all use?",
  },
  {
    ...ON_LINKEDIN,
    message: "Hi Emil, saw you asked about missed appointments. Worth a look?",
    name: "Emil Osei",
    score: 80,
    text: "Does anyone have a good answer to missed appointments?",
  },
];

function requireFound<T>(value: T | null | undefined): T {
  if (value == null) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return value;
}

/** Lets the next step of a lead happen now, whatever it still waits for. */
async function runWaitingStep(organizationId: string, leadId: string): Promise<void> {
  const { campaignSequence, lead, leadStep, sendingAccount } = repositories;
  const { id } = requireFound(await lead.findByIdAndOrganizationId(leadId, organizationId));
  const steps = await leadStep.listByLead(id);
  const step = requireFound(steps.find(({ state }) => state === LeadStepState.waiting));
  const { senderId: userId } = requireFound(await campaignSequence.findRunning(step.campaignId));
  const accounts = await sendingAccount.listConnected({ organizationId, userId });
  await Promise.all(accounts.map(async (account) => releaseClaim(paceKeyOf(account))));

  const now = new Date();
  await leadStep.change(step, { dueAt: now, handedOutAt: now, waitsUntil: now });
  await runStep(step.id);
}

export function registerOrganizationSequenceE2eRoutes(app: OpenAPIHono<AppEnv>): void {
  if (!env.E2E) {
    return;
  }

  app.put(E2E_SEQUENCE_LEADS_ROUTE, userLimiter(time.ONE_MINUTE, 60), async (c) => {
    requireUser(c);
    requireE2eFixtureAccess(c);

    const organizationId = requireOrganizationIdParam(c);
    const { campaignId } = await requireJsonBody(c, SeedSequenceE2eBodySchema);
    await requireOrganizationOwner(c, organizationId);
    const campaign = requireFound(await findCampaignOfOrganization(organizationId, campaignId));
    const place = { ...campaignIdsOf(campaign), organizationId };
    await Promise.all(SEEDED_LEADS.map((lead) => seedLead(place, lead)));

    return c.json({ success: true as const }, httpStatus.OK);
  });

  app.put(E2E_SEQUENCE_STEP_ROUTE, userLimiter(time.ONE_MINUTE, 60), async (c) => {
    requireUser(c);
    requireE2eFixtureAccess(c);

    const organizationId = requireOrganizationIdParam(c);
    const { leadId } = await requireJsonBody(c, RunLeadStepE2eBodySchema);
    await requireOrganizationOwner(c, organizationId);
    await runWaitingStep(organizationId, leadId);

    return c.json({ success: true as const }, httpStatus.OK);
  });
}
