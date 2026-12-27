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
import type { UnfinishedJob } from "../handlers.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import {
  canonicalProfileUrl,
  deleteIfRemoved,
  isPersonProfile,
  isRedditPerson,
} from "../person.js";
import { previewConstants } from "../preview/constants.js";
import { enqueuePreviewLeads } from "../preview/resume-paid-work.js";
import { settlePreviewLead } from "../preview/settle-lead.js";
import {
  BudgetRefusedError,
  currentUnpaidRun,
  inRunOfLead,
  reportBudgetRefusal,
} from "../preview/unpaid-run.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import { findProductAfterWait } from "../targeting/after-wait.js";
import { hideMismatch } from "../targeting/hidden-leads.js";
import { findSettledProduct } from "../targeting/settle-targeting.js";
import { hasTargets } from "../targeting/targets.js";
import { usageRecorder } from "../usage.js";
import { VendorError } from "../vendor-error.js";

const ASKING = "asking";

const PAID_BY_ANOTHER_LEAD_DELAY_SECONDS = time.ONE_MINUTE / time.ONE_SECOND;
const MAX_COMPANY_WAITS = COMPANY_CLAIM_MS / time.ONE_MINUTE + 1;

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
  const { id: leadId, productId } = lead;
  const claimKey = `engine:preview-employee:${leadId}`;

  if (!(await claimOnce(claimKey, previewConstants.windowMs, ASKING))) {
    const found = await readClaim(claimKey);
    return found === ASKING ? null : found;
  }

  let profileUrl: string | null;

  try {
    profileUrl = await findEmployee(lead, companyDomain, usageRecorder({ leadId, productId }));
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
  const isUnpaid = currentUnpaidRun() !== undefined;

  if (isUnpaid && isRedditPerson(personKey)) {
    return null;
  }

  if (person !== null) {
    return person.profileUrl;
  }

  if (isPersonProfile(personKey) || isRedditPerson(personKey)) {
    return personKey;
  }

  const companyDomain = isUnpaid ? employerToAsk(lead) : null;
  return companyDomain === null ? null : findEmployeeOnce(lead, companyDomain);
}

async function linkOrKeep(
  lead: LeadWithContext,
  profileUrl: string,
): Promise<LookupOutcome | null> {
  const outcome = await skipOnVendorFailure(lead.id, () => linkPerson(lead, profileUrl));

  if (outcome === null && currentUnpaidRun() === undefined) {
    await storePerson(lead, profileUrl, { answer: "not_asked" });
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

  const product = await findSettledProduct(productId);
  return product !== null && hasTargets(product);
}

async function weighWithDetails(leadId: string): Promise<void> {
  const lead = await repositories.lead.findById(leadId);
  const product = lead === null ? null : await findSettledProduct(lead.productId);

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

async function addPreviewPhoto(lead: LeadWithContext): Promise<void> {
  const { personKey } = lead;

  if (isRedditPerson(personKey)) {
    await addPerson(lead, personKey);
  }
}

async function markReady({ id: leadId, organizationId }: LeadWithContext): Promise<void> {
  if (
    await repositories.lead.updateIfStatus(leadId, [LeadStatus.new], { status: LeadStatus.ready })
  ) {
    await repositories.leadEvent.append({ organizationId, leadId, type: "ready" });
  }
}

async function enrichNewLead(
  lead: LeadWithContext,
  message: EngineMessageOf<"lead.enrich">,
): Promise<void> {
  const { companyWaits = 0, leadId } = message;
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

  if (!isUnpaid) {
    if (!(await hideMismatch(leadId))) {
      await markReady(lead);
    }
  } else if (await settlePreviewLead({ leadId, productId: lead.productId })) {
    await addPreviewPhoto(lead);
  }
}

async function enrichLead(
  message: EngineMessageOf<"lead.enrich">,
): Promise<UnfinishedJob | undefined> {
  const { factsOnly = false, leadId } = message;
  const lead = await repositories.lead.findById(leadId);

  if (lead !== null && factsOnly) {
    await addMissingFacts(lead);
    return undefined;
  }

  if (lead?.status === LeadStatus.hidden && currentUnpaidRun() !== undefined) {
    await enqueuePreviewLeads(lead.productId);
  }

  const product =
    lead?.status === LeadStatus.new ? await findProductAfterWait(lead.productId, message) : null;

  if (product === "waiting") {
    return product;
  }

  if (lead === null || product === null) {
    return undefined;
  }

  await enrichNewLead(lead, message);
  return undefined;
}

export async function enrichLeadJob(
  message: EngineMessageOf<"lead.enrich">,
): Promise<UnfinishedJob | undefined> {
  const { leadId } = message;

  await refreshLeadKeys(leadId);
  const unfinished = await inRunOfLead(leadId, async () => enrichLead(message));
  await refreshLeadKeys(leadId);

  return unfinished;
}
