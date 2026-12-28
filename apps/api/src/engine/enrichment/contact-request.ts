import { type Lead, type LeadWithContext, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import { shownCompaniesOf } from "../lead-facts.js";
import { hasUsableKey, reportMissingKey } from "../missing-key.js";
import { type ContactTarget, contactTargetOf } from "./contact-clues.js";
import { contactSearchOf, paidSearchOf } from "./contact-state.js";

export type RequestedLead = LeadWithContext & { contactRequestedAt: Date };

const { requestLifetimeMs, startsPerDay } = engineConstants.contactSearch;

async function startSearch(leadId: string, target: ContactTarget): Promise<boolean> {
  const { secret } = paidSearchOf(target);

  if (!hasUsableKey(secret)) {
    await reportMissingKey(secret);
    return false;
  }

  const places = await claimPlaces(
    [{ count: startsPerDay, key: `engine:contact-search:${leadId}`, lifetimeMs: time.ONE_DAY }],
    { id: leadId },
  );

  if (places === null) {
    return false;
  }

  try {
    await enqueue({ type: "lead.contact", leadId });
    return true;
  } catch (err) {
    await releasePlaces(places);
    reportError(err, { extra: { leadId, phase: "lead_contact_request" } });
    return false;
  }
}

export async function requestContactSearch(lead: LeadWithContext): Promise<void> {
  const { id: leadId } = lead;
  const company = (await shownCompaniesOf([lead])).get(leadId);
  const target = contactTargetOf(lead, company);
  const state = await contactSearchOf(lead, company);

  if (target === null || (state !== "available" && state !== "failed")) {
    return;
  }

  const now = new Date();
  const requestedBefore = new Date(now.getTime() - requestLifetimeMs);

  if (!(await repositories.lead.requestContactSearch(leadId, { now, requestedBefore }))) {
    return;
  }

  if (!(await startSearch(leadId, target))) {
    await repositories.lead.updateIfContactUnchanged(
      { contactRequestedAt: now, id: leadId },
      { contactFailedAt: new Date(), contactRequestedAt: null },
    );
  }
}

export async function endContactRequest(
  { contactRequestedAt, id }: Pick<Lead, "contactRequestedAt" | "id">,
  result: "done" | "failed",
): Promise<void> {
  await repositories.lead.updateIfContactUnchanged(
    { contactRequestedAt, id },
    { contactFailedAt: result === "failed" ? new Date() : null, contactRequestedAt: null },
  );
}
