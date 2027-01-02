import { settledValue } from "@huglead/async-utils";
import { foundLeadStatuses, LeadStatus, type LeadWithContext, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, readClaim, releaseClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { enqueue } from "../enqueue.js";
import {
  COMPANY_CLAIM_MS,
  type CompanyLookup,
  lookUpCompany,
} from "../enrichment/company-lookup.js";
import { findEmployee } from "../enrichment/find-employee.js";
import { linkPerson, type LookupOutcome, storePerson } from "../enrichment/lead-person.js";
import { employerToAsk } from "../enrichment/lead-profile.js";
import { countLead } from "../grading/count-lead.js";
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
import { findLeadProductAfterWait } from "../targeting/after-wait.js";
import { hideIfRuledOut } from "../targeting/hidden-leads.js";
import {
  candidatesOf,
  findProvenLead,
  placeLead,
  type Placement,
} from "../targeting/place-lead.js";
import { hasTargets } from "../targeting/targets.js";
import { isThrowaway } from "../targeting/throwaway.js";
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
  keepsProfile?: boolean,
): Promise<LookupOutcome | null> {
  const outcome = await skipOnVendorFailure(lead.id, () =>
    linkPerson(lead, profileUrl, { keepsProfile }),
  );

  if (outcome === null && currentUnpaidRun() === undefined) {
    await storePerson(lead, profileUrl, { answer: "not_asked" });
  }

  return outcome;
}

async function addPerson(
  lead: LeadWithContext,
  profileUrl: string,
  keepsProfile?: boolean,
): Promise<LookupOutcome | null> {
  const [lookup] = await Promise.allSettled([linkOrKeep(lead, profileUrl, keepsProfile)]);
  const isRemoved = await deleteIfRemoved(profileUrl);
  const outcome = settledValue(lookup);

  return isRemoved ? "removed" : outcome;
}

async function lookUpEmployer(lead: LeadWithContext): Promise<CompanyLookup> {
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

    reportError(err, { extra: { phase: "lead_company", leadId: lead.id } });
    return "settled";
  }
}

async function mustWaitFor(lookup: CompanyLookup, lead: LeadWithContext): Promise<boolean> {
  if (lookup !== "asked_by_another_lead") {
    return lookup === "named_by_another_lead";
  }

  return (await candidatesOf(lead)).some(
    ({ product }) =>
      hasTargets(product) || product.competitors.length > 0 || product.exclusions.length > 0,
  );
}

async function waitsForEmployer(
  lead: LeadWithContext,
  message: EngineMessageOf<"lead.enrich">,
): Promise<boolean> {
  const { companyWaits = 0 } = message;
  const lookup = await lookUpEmployer(lead);

  if (companyWaits >= MAX_COMPANY_WAITS || !(await mustWaitFor(lookup, lead))) {
    return false;
  }

  await enqueue(
    { ...message, companyWaits: companyWaits + 1 },
    {
      delaySeconds:
        currentUnpaidRun() === undefined
          ? PAID_BY_ANOTHER_LEAD_DELAY_SECONDS
          : previewConstants.busyRetrySeconds,
    },
  );

  return true;
}

async function addMissingFacts(lead: LeadWithContext): Promise<LookupOutcome | null> {
  const profileUrl = foundLeadStatuses.includes(lead.status) ? await findProfile(lead) : null;

  return profileUrl === null || (await deleteIfRemoved(profileUrl))
    ? null
    : addPerson(lead, profileUrl);
}

async function addRedditProfile(lead: LeadWithContext): Promise<void> {
  const { id: leadId, personKey, productId } = lead;

  if (isRedditPerson(personKey)) {
    await addPerson(lead, personKey);
    await settlePreviewLead({ leadId, productId });
  }
}

async function settleLead(
  lead: LeadWithContext,
  message: EngineMessageOf<"lead.enrich">,
): Promise<void> {
  const { id: leadId, organizationId } = lead;
  const lookedUp: LeadWithContext[] = [];
  let placed: Placement = lead;

  while (placed !== null && typeof placed === "object") {
    if (!isThrowaway(placed)) {
      if (await waitsForEmployer(placed, message)) {
        return;
      }

      lookedUp.push(placed);
    }

    placed = await placeLead(leadId, { status: LeadStatus.ready }, lookedUp);
  }

  if (placed === "fitting") {
    await repositories.leadEvent.append({ organizationId, leadId, type: "ready" });
  }
}

async function enrichNewLead(
  lead: LeadWithContext,
  message: EngineMessageOf<"lead.enrich">,
): Promise<void> {
  const { keepsProfile, leadId } = message;
  const knownUrl = lead.person?.profileUrl ?? canonicalProfileUrl(lead.personKey);

  if (knownUrl !== null && (await deleteIfRemoved(knownUrl))) {
    return;
  }

  const profileUrl = await skipOnVendorFailure(leadId, () => findProfile(lead));
  const outcome = profileUrl === null ? null : await addPerson(lead, profileUrl, keepsProfile);

  if (outcome === "removed") {
    return;
  }

  if (outcome === "paid_by_another_lead") {
    await enqueue(message, { delaySeconds: PAID_BY_ANOTHER_LEAD_DELAY_SECONDS });
    return;
  }

  const found = await findProvenLead(leadId);

  if (found === null) {
    return;
  }

  if (currentUnpaidRun() === undefined) {
    await settleLead(found, message);
    return;
  }

  if (
    !(await waitsForEmployer(found, message)) &&
    (await settlePreviewLead({ leadId, productId: lead.productId }))
  ) {
    await addRedditProfile(lead);
  }
}

async function enrichLead(
  message: EngineMessageOf<"lead.enrich">,
): Promise<UnfinishedJob | undefined> {
  const { factsOnly = false, leadId } = message;
  const lead = await repositories.lead.findById(leadId);

  if (lead !== null && factsOnly) {
    const outcome = await addMissingFacts(lead);
    await hideIfRuledOut(leadId, outcome === "linked" ? { before: lead } : null);
    return undefined;
  }

  if (lead !== null && lead.status !== LeadStatus.new) {
    const { campaignId, topSignalId: signalId } = lead;
    await countLead({ campaignId, leadId, signalId }, new Date());
  }

  if (lead?.status === LeadStatus.hidden && currentUnpaidRun() !== undefined) {
    await enqueuePreviewLeads(lead.productId);
  }

  const product =
    lead?.status === LeadStatus.new ? await findLeadProductAfterWait(lead, message) : null;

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
