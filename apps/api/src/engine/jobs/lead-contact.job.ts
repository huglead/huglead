import { type LeadWithContext, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import { type ContactTarget, contactTargetOf } from "../enrichment/contact-clues.js";
import { endContactRequest } from "../enrichment/contact-request.js";
import { searchContact } from "../enrichment/contact-search.js";
import { contactAnswerOf, isSearchingContact, needsContact } from "../enrichment/contact-state.js";
import type { UnfinishedJob } from "../handlers.js";
import { shownCompaniesOf } from "../lead-facts.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { profileHash } from "../person.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import { VendorError } from "../vendor-error.js";

interface OpenRequest {
  /** Null when there is nothing left to search for. */
  claimKey: string | null;
  lead: LeadWithContext;
  target: ContactTarget | null;
}

/** One person is looked up once at a time, whichever lead or job asks. */
function claimKeyOf(target: ContactTarget): string {
  const profileUrl =
    target.kind === "company"
      ? null
      : ((target.isTyped ? null : target.ownProfileUrl) ??
        target.clues.linkedinUrl ??
        target.clues.xUrl);

  return profileUrl === null
    ? `engine:contact:${target.hash}`
    : `engine:enrich:${profileHash(profileUrl)}`;
}

/** A job that is delivered again must not pay for a second search, whoever the first one found. */
function hasAsked({ contactSearchedAt }: LeadWithContext, requestedAt: Date): boolean {
  return contactSearchedAt !== null && contactSearchedAt >= requestedAt;
}

async function openRequestOf(leadId: string): Promise<OpenRequest | null> {
  const lead = await repositories.lead.findById(leadId);

  if (lead === null || lead.contactRequestedAt === null) {
    return null;
  }

  const companies = await shownCompaniesOf([lead]);
  const target = contactTargetOf(lead, companies.get(leadId));
  const isDue =
    target !== null &&
    needsContact(lead) &&
    !hasAsked(lead, lead.contactRequestedAt) &&
    contactAnswerOf(lead, target) === null;

  return { claimKey: isDue ? claimKeyOf(target) : null, lead, target };
}

async function reportProblem(error: VendorError, leadId: string): Promise<void> {
  if (isMissingKey(error)) {
    await reportMissingKey("CONTEXT_DEV_API_KEY");
  } else if (isBalanceRefusal(error)) {
    await reportEmptyBalance(error);
  } else {
    reportError(error, { extra: { leadId, phase: "lead_contact" } });
  }
}

async function searchFor(lead: LeadWithContext, target: ContactTarget): Promise<void> {
  try {
    await searchContact(lead, target);
  } catch (err) {
    if (!(err instanceof VendorError)) {
      throw err;
    }

    await reportProblem(err, lead.id);
  }

  // A search without an answer has ended its request already.
  await endContactRequest(lead, "done");
  await refreshLeadKeys(lead.id);
}

export async function leadContactJob({
  leadId,
  type,
}: EngineMessageOf<"lead.contact">): Promise<UnfinishedJob | undefined> {
  const request = await openRequestOf(leadId);

  if (request === null) {
    return undefined;
  }

  const { claimKey, lead } = request;

  if (claimKey === null) {
    await endContactRequest(lead, "done");
    return undefined;
  }

  if (!(await claimOnce(claimKey, time.FIVE_MINUTES))) {
    if (!isSearchingContact(lead)) {
      await endContactRequest(lead, "failed");
      return undefined;
    }

    await enqueue(
      { type, leadId },
      { delaySeconds: engineConstants.contactSearch.busyRetrySeconds },
    );
    return "waiting";
  }

  try {
    // Whoever held the claim before may have found the answer, and the details can have changed.
    const current = await openRequestOf(leadId);

    if (current !== null && current.target !== null && current.claimKey === claimKey) {
      await searchFor(current.lead, current.target);
    } else if (current !== null) {
      await endContactRequest(current.lead, "done");
    }
  } finally {
    await releaseClaim(claimKey);
  }

  return undefined;
}
