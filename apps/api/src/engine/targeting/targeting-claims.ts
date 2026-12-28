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

function sessionKey(productId: string): string {
  return `engine:targeting-session:${productId}`;
}

function appliedKey(productId: string): string {
  return `engine:targeting-applied:${productId}`;
}

function sentKey(productId: string): string {
  return `engine:targeting-sent:${productId}`;
}

export async function startTargetingSession(
  productId: string,
  startedAt: string,
): Promise<boolean> {
  return claimOnce(sessionKey(productId), expiresMs, startedAt);
}

export async function targetingSessionStart(productId: string): Promise<string | null> {
  return readClaim(sessionKey(productId));
}

export async function endTargetingSession(productId: string, startedAt: string): Promise<void> {
  await releaseClaim(sessionKey(productId), startedAt);
}

export async function rememberFirstApplied(
  productId: string,
  applied: AppliedTargeting,
): Promise<boolean> {
  return claimOnce(appliedKey(productId), appliedForMs, JSON.stringify(applied));
}

export async function rememberApplied(productId: string, applied: AppliedTargeting): Promise<void> {
  await replaceClaim(appliedKey(productId), appliedForMs, JSON.stringify(applied));
}

export async function lastApplied(productId: string): Promise<AppliedTargeting | null> {
  const stored = await readClaim(appliedKey(productId));
  return stored === null ? null : JsonTextSchema.pipe(AppliedTargetingSchema).parse(stored);
}

export async function markWorkSent(
  productId: string,
  { id }: Pick<AppliedTargeting, "id">,
): Promise<void> {
  await replaceClaim(sentKey(productId), appliedForMs, id);
}

export async function isWorkSent(productId: string, applied: AppliedTargeting): Promise<boolean> {
  return applied.work.length === 0 || (await readClaim(sentKey(productId))) === applied.id;
}
