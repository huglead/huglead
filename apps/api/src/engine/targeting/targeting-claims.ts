import * as z from "zod";
import { claimOnce, readClaim, releaseClaim, replaceClaim } from "../../lib/claims.js";
import { JsonTextSchema } from "../../lib/json-text.js";
import { engineConstants } from "../constants.js";
import { EngineMessageSchema, TargetingSchema } from "../messages.js";

const { appliedForMs, expiresMs } = engineConstants.targetingChanges;

const AppliedTargetingSchema = z.object({
  id: z.string(),
  targeting: TargetingSchema,
  targetsChangedAt: z.string().optional(),
  work: z.array(EngineMessageSchema),
});

export type AppliedTargeting = z.infer<typeof AppliedTargetingSchema>;

function sessionKey(campaignId: string): string {
  return `engine:targeting-session:${campaignId}`;
}

function appliedKey(campaignId: string): string {
  return `engine:targeting-applied:${campaignId}`;
}

function sentKey(campaignId: string): string {
  return `engine:targeting-sent:${campaignId}`;
}

export async function startTargetingSession(
  campaignId: string,
  startedAt: string,
): Promise<boolean> {
  return claimOnce(sessionKey(campaignId), expiresMs, startedAt);
}

export async function targetingSessionStart(campaignId: string): Promise<string | null> {
  return readClaim(sessionKey(campaignId));
}

export async function endTargetingSession(campaignId: string, startedAt: string): Promise<void> {
  await releaseClaim(sessionKey(campaignId), startedAt);
}

export async function rememberFirstApplied(
  campaignId: string,
  applied: AppliedTargeting,
): Promise<boolean> {
  return claimOnce(appliedKey(campaignId), appliedForMs, JSON.stringify(applied));
}

export async function rememberApplied(
  campaignId: string,
  applied: AppliedTargeting,
): Promise<void> {
  await replaceClaim(appliedKey(campaignId), appliedForMs, JSON.stringify(applied));
}

export async function lastApplied(campaignId: string): Promise<AppliedTargeting | null> {
  const stored = await readClaim(appliedKey(campaignId));
  return stored === null ? null : JsonTextSchema.pipe(AppliedTargetingSchema).parse(stored);
}

export async function markWorkSent(
  campaignId: string,
  { id }: Pick<AppliedTargeting, "id">,
): Promise<void> {
  await replaceClaim(sentKey(campaignId), appliedForMs, id);
}

export async function isWorkSent(campaignId: string, applied: AppliedTargeting): Promise<boolean> {
  return applied.work.length === 0 || (await readClaim(sentKey(campaignId))) === applied.id;
}
