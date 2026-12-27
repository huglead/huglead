import { settledValue } from "@huglead/async-utils";
import { foundLeadStatuses, LeadStatus, type LeadWithContext, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, readClaim, releaseClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { enqueue } from "../enqueue.js";
import { COMPANY_CLAIM_MS, type CompanyLookup, lookUpCompany } from "../enrichment/company.js";
import { findEmployee } from "../enrichment/find-employee.js";
import { linkPerson, type LookupOutcome, storePerson } from "../enrichment/lead-person.js";
import { employerToAsk } from "../enrichment/lead-profile.js";
import { decidedLeadsOf, learnFrom } from "../grading/rejection-lessons.js";
import { weighLead } from "../grading/weigh-grades.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import {
  canonicalProfileUrl,
  isPersonProfile,
  isRedditPerson,
  removedProfilesOf,
  removePerson,
} from "../person.js";
import { previewConstants } from "../preview/constants.js";
import { enqueuePreviewLeads } from "../preview/resume-paid-work.js";
import {
  BudgetRefusedError,
  currentUnpaidRun,
  inRunOfLead,
  reportBudgetRefusal,
} from "../preview/unpaid-run.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import { hideMismatch } from "../targeting/hidden-leads.js";
import { hasTargets } from "../targeting/targets.js";
import { VendorError } from "../vendor-error.js";

const ASKING = "asking";

const PAID_BY_ANOTHER_LEAD_DELAY_SECONDS = time.ONE_MINUTE / time.ONE_SECOND;
const MAX_COMPANY_WAITS = COMPANY_CLAIM_MS / time.ONE_MINUTE + 1;

async function deleteIfRemoved(profileUrl: string): Promise<boolean> {
  const removed = (await removedProfilesOf([profileUrl])).size > 0;

  if (removed) {
    await removePerson(profileUrl);
  }

  return removed;
}

async function skipOnVendorFailure<T>(leadId: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof VendorError)) {
      throw err;
    }

    if (isMissingKey(err)) {
      await reportMissingKey("CONTEXT_DEV_API_KEY");
      return null;
    }

    if (err.retryable && (await claimOnce(`engine:enrich-retry:${leadId}`, time.ONE_DAY))) {
      throw err;
    }

    reportError(err, { extra: { phase: "lead_enrich", leadId } });
    return null;
  }
}

async function findEmployeeOnce(
  lead: LeadWithContext,
  companyDomain: string,
): Promise<string | null> {
  const claimKey = `engine:preview-employee:${lead.id}`;

  if (!(await claimOnce(claimKey, previewConstants.windowMs, ASKING))) {
    const found = await readClaim(claimKey);
    return found === ASKING ? null : found;
  }

  let profileUrl: string | null;

  try {
    profileUrl = await findEmployee(lead, companyDomain);
  } catch (err) {
    await releaseClaim(claimKey);
    throw err;
  }

  if (profileUrl !== null) {
    await releaseClaim(claimKey);
    await claimOnce(claimKey, previewConstants.windowMs, profileUrl);
  }

  return profileUrl;
}

async function findProfile(lead: LeadWithContext): Promise<string | null> {
  const { person, personKey } = lead;

  if (person !== null) {
    return person.profileUrl;
  }

  if (isPersonProfile(personKey)) {
    return personKey;
  }

  if (currentUnpaidRun() === undefined) {
    return isRedditPerson(personKey) ? personKey : null;
  }

  const companyDomain = employerToAsk(lead);
  return companyDomain === null ? null : findEmployeeOnce(lead, companyDomain);
}

async function linkOrKeep(
  lead: LeadWithContext,
  profileUrl: string,
): Promise<LookupOutcome | null> {
  const outcome = await skipOnVendorFailure(lead.id, () => linkPerson(lead, profileUrl));

  if (outcome === null && currentUnpaidRun() === undefined) {
    await storePerson(lead, profileUrl, "not_asked");
  }

  return outcome;
}

async function addPerson(lead: LeadWithContext, profileUrl: string): Promise<LookupOutcome | null> {
  const [lookup] = await Promise.allSettled([linkOrKeep(lead, profileUrl)]);
  const isRemoved = await deleteIfRemoved(profileUrl);
  const outcome = settledValue(lookup);

  return isRemoved ? "removed" : outcome;
}

async function lookUpEmployer(leadId: string): Promise<CompanyLookup> {
  const lead = await repositories.lead.findById(leadId);

  if (lead === null) {
    return "settled";
  }

  try {
    return await lookUpCompany(lead);
  } catch (err) {
    if (err instanceof BudgetRefusedError && ["ended", "over_limit"].includes(err.reason)) {
      await reportBudgetRefusal(err);
      return "settled";
    }

    if (!(err instanceof VendorError)) {
      throw err;
    }

    reportError(err, { extra: { phase: "lead_company", leadId } });
    return "settled";
  }
}

async function mustWaitFor(
  lookup: CompanyLookup,
  { productId }: LeadWithContext,
): Promise<boolean> {
  if (lookup !== "asked_by_another_lead") {
    return lookup === "named_by_another_lead";
  }

  const product = await repositories.product.findById(productId);
  return product !== null && hasTargets(product);
}

async function weighWithDetails(leadId: string): Promise<void> {
  const lead = await repositories.lead.findById(leadId);
  const product = lead === null ? null : await repositories.product.findById(lead.productId);

  if (lead === null || product === null) {
    return;
  }

  const learned = await learnFrom(product, await decidedLeadsOf(product.id));

  if (learned.lessons.length > 0) {
    await weighLead(lead, learned);
  }
}

async function addMissingFacts(lead: LeadWithContext): Promise<void> {
  const profileUrl = foundLeadStatuses.includes(lead.status) ? await findProfile(lead) : null;

  if (profileUrl !== null && !(await deleteIfRemoved(profileUrl))) {
    await addPerson(lead, profileUrl);
  }
}

async function markLookupEnded({ id: leadId }: LeadWithContext): Promise<void> {
  await repositories.lead.updateIfStatus(leadId, [LeadStatus.new], { lookupEndedAt: new Date() });
}

async function markReady({ id: leadId, organizationId }: LeadWithContext): Promise<void> {
  if (
    await repositories.lead.updateIfStatus(leadId, [LeadStatus.new], { status: LeadStatus.ready })
  ) {
    await repositories.leadEvent.append({ organizationId, leadId, type: "ready" });
  }
}

async function enrichLead(message: EngineMessageOf<"lead.enrich">): Promise<void> {
  const { companyWaits = 0, factsOnly = false, leadId } = message;
  const lead = await repositories.lead.findById(leadId);

  if (lead !== null && factsOnly) {
    await addMissingFacts(lead);
    return;
  }

  if (lead?.status === LeadStatus.hidden && currentUnpaidRun() !== undefined) {
    await enqueuePreviewLeads(lead.productId);
  }

  if (lead?.status !== LeadStatus.new) {
    return;
  }

  const knownUrl = lead.person?.profileUrl ?? canonicalProfileUrl(lead.personKey);

  if (knownUrl !== null && (await deleteIfRemoved(knownUrl))) {
    return;
  }

  const profileUrl = await skipOnVendorFailure(leadId, () => findProfile(lead));
  const outcome = profileUrl === null ? null : await addPerson(lead, profileUrl);

  if (outcome === "removed") {
    return;
  }

  if (outcome === "paid_by_another_lead") {
    await enqueue(message, { delaySeconds: PAID_BY_ANOTHER_LEAD_DELAY_SECONDS });
    return;
  }

  const isUnpaid = currentUnpaidRun() !== undefined;

  if (outcome === null && isUnpaid) {
    await markLookupEnded(lead);
  }

  const lookup = await lookUpEmployer(leadId);

  if (companyWaits < MAX_COMPANY_WAITS && (await mustWaitFor(lookup, lead))) {
    await enqueue(
      { ...message, companyWaits: companyWaits + 1 },
      {
        delaySeconds: isUnpaid
          ? previewConstants.busyRetrySeconds
          : PAID_BY_ANOTHER_LEAD_DELAY_SECONDS,
      },
    );
    return;
  }

  await weighWithDetails(leadId);

  if (!(await hideMismatch(leadId))) {
    if (!isUnpaid) {
      await markReady(lead);
    }
  } else if (isUnpaid) {
    await enqueuePreviewLeads(lead.productId);
  }
}

export async function enrichLeadJob(message: EngineMessageOf<"lead.enrich">): Promise<void> {
  const { leadId } = message;

  // A lookup can take minutes; the lead can be searched by what its post shows until then.
  await refreshLeadKeys(leadId);
  await inRunOfLead(leadId, async () => enrichLead(message));
  await refreshLeadKeys(leadId);
}
