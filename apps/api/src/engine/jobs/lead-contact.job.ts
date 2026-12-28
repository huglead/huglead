import { repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import { type ContactTarget, contactTargetOf } from "../enrichment/contact-clues.js";
import { endContactRequest, type RequestedLead } from "../enrichment/contact-request.js";
import { searchContact, type SearchStep } from "../enrichment/contact-search.js";
import {
  contactAnswerOf,
  isSearchingContact,
  needsContact,
  sharedSearchOf,
} from "../enrichment/contact-state.js";
import type { UnfinishedJob } from "../handlers.js";
import { shownCompaniesOf } from "../lead-facts.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { profileHash } from "../person.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import { VendorError } from "../vendor-error.js";

interface OpenRequest {
  claimKey: string | null;
  lead: RequestedLead;
  target: ContactTarget | null;
}

function searchedProfileOf(target: ContactTarget): string | null {
  switch (target.kind) {
    case "company":
      return null;
    case "linkedin":
      return target.linkedinUrl;
    case "person": {
      const { clues, isTyped, ownProfileUrl } = target;
      return (isTyped ? null : ownProfileUrl) ?? clues.linkedinUrl ?? clues.xUrl;
    }
  }
}

function claimKeyOf(target: ContactTarget): string {
  const profileUrl = searchedProfileOf(target);

  return profileUrl === null
    ? `engine:contact:${target.hash}`
    : `engine:enrich:${profileHash(profileUrl)}`;
}

function hasAsked(lead: RequestedLead, target: ContactTarget): boolean {
  const { contactRequestedAt, contactSearchedAt } = lead;
  const shared = target.kind === "person" ? sharedSearchOf(lead, target) : null;

  return [contactSearchedAt, shared?.contactCheckedAt].some(
    (askedAt) => askedAt != null && askedAt >= contactRequestedAt,
  );
}

async function openRequestOf(leadId: string): Promise<OpenRequest | null> {
  const stored = await repositories.lead.findById(leadId);
  const contactRequestedAt = stored?.contactRequestedAt ?? null;

  if (stored === null || contactRequestedAt === null) {
    return null;
  }

  const lead = { ...stored, contactRequestedAt };
  const companies = await shownCompaniesOf([lead]);
  const target = contactTargetOf(lead, companies.get(leadId));
  const isDue =
    target !== null &&
    needsContact(lead) &&
    !hasAsked(lead, target) &&
    contactAnswerOf(lead, target) === null;

  return { claimKey: isDue ? claimKeyOf(target) : null, lead, target };
}

async function reportProblem(error: VendorError, leadId: string): Promise<void> {
  if (isMissingKey(error)) {
    await reportMissingKey(error.provider === "treg" ? "TREG_TOKEN" : "CONTEXT_DEV_API_KEY");
  } else if (isBalanceRefusal(error)) {
    await reportEmptyBalance(error);
  } else {
    reportError(error, { extra: { leadId, phase: "lead_contact" } });
  }
}

async function searchFor(lead: RequestedLead, target: ContactTarget): Promise<SearchStep> {
  let step: SearchStep = "done";

  try {
    step = await searchContact(lead, target);
  } catch (err) {
    if (!(err instanceof VendorError)) {
      throw err;
    }

    await reportProblem(err, lead.id);
  }

  if (step === "done") {
    await endContactRequest(lead, step);
  }

  await refreshLeadKeys(lead.id);
  return step;
}

export async function leadContactJob(
  message: EngineMessageOf<"lead.contact">,
): Promise<UnfinishedJob | undefined> {
  const { leadId } = message;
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

    await enqueue(message, { delaySeconds: engineConstants.contactSearch.busyRetrySeconds });
    return "waiting";
  }

  let step: SearchStep = "done";

  try {
    const current = await openRequestOf(leadId);

    if (current !== null && current.target !== null && current.claimKey === claimKey) {
      step = await searchFor(current.lead, current.target);
    } else if (current !== null) {
      await endContactRequest(current.lead, "done");
    }
  } finally {
    await releaseClaim(claimKey);
  }

  return step === "person_found" ? leadContactJob(message) : undefined;
}
