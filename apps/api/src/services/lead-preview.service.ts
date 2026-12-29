import {
  type Campaign,
  type CampaignProduct,
  type Company,
  type LeadGrade,
  LeadStatus,
  type LeadWithContext,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { isPlanningPreview, type LeadPreviewDto, type PreviewLeadDto } from "@huglead/shared/dtos";
import { findFirstCampaignProduct } from "../engine/campaign-product.js";
import { engineConstants } from "../engine/constants.js";
import {
  companiesOf,
  employerOf,
  knownCompanyOf,
  namedEmployerOf,
} from "../engine/enrichment/company.js";
import { hasProfileToFind } from "../engine/enrichment/lead-profile.js";
import { isRedditPerson } from "../engine/person.js";
import { previewConstants, previewStartOf } from "../engine/preview/constants.js";
import {
  isBeingLookedUp,
  listedAtOf,
  type PreviewLeadProgress,
  previewStatusOf,
} from "../engine/preview/preview-status.js";
import { liveOf } from "../engine/profile/searches.js";
import { signalSources } from "../engine/sources/registry.js";
import { isFitting } from "../engine/targeting/mismatch.js";
import { hasTargets } from "../engine/targeting/targets.js";
import { cleanUntrustedField } from "../engine/untrusted-text.js";
import { toLeadSummary } from "./lead.service.js";
import { OrganizationAccessRestrictedError } from "./organization-plan.service.js";

interface PreviewLead extends PreviewLeadProgress {
  company: Company | undefined;
  grades: readonly LeadGrade[];
  isMismatch: boolean;
  lead: LeadWithContext;
}

async function firstLeadsOf({ id: productId }: CampaignProduct): Promise<LeadWithContext[]> {
  return repositories.lead.listFirstFound({ limit: previewConstants.leadGoal, productId });
}

function areDetailsKnown(
  lead: LeadWithContext,
  company: Company | undefined,
  product: CampaignProduct,
): boolean {
  if (lead.lookupEndedAt !== null) {
    return true;
  }

  const { domain, id, linkedinUrl } = knownCompanyOf(lead);
  const hasKey = [domain, id, linkedinUrl].some((key) => key !== null);
  const hasCompany = hasKey || (hasTargets(product) && namedEmployerOf(lead) !== null);
  const isPersonLookedUp = lead.personId !== null || !hasProfileToFind(lead);

  return isPersonLookedUp && (!hasCompany || company?.enrichedAt != null);
}

function isPhotoPending({ lead, listedAt }: PreviewLead, now: Date): boolean {
  const isLookedUp = lead.personId !== null || !isRedditPerson(lead.personKey);
  return isBeingLookedUp({ isLookedUp, listedAt }, now);
}

function isReasonKnown({ topSignal }: LeadWithContext, grades: readonly LeadGrade[]): boolean {
  return topSignal === null || grades.length > 0;
}

function toPreviewLead(
  { company, grades, lead }: Pick<PreviewLead, "company" | "grades" | "lead">,
  product: CampaignProduct,
): Omit<PreviewLead, "listedAt"> {
  const isNew = lead.status === LeadStatus.new;
  const facts = { company, employer: employerOf(lead, company), person: lead.person };
  const isMismatched = isNew && !isFitting(facts, product);

  return {
    company,
    grades,
    isLookedUp:
      isReasonKnown(lead, grades) &&
      (!isNew || (!isMismatched && areDetailsKnown(lead, company, product))),
    isMismatch: isMismatched,
    lead,
  };
}

function toPreviewLeadDto(
  { company, grades, lead }: PreviewLead,
  campaign: Campaign,
): PreviewLeadDto {
  return {
    ...toLeadSummary(lead, grades, [campaign], company),
    industry: cleanUntrustedField(company?.industry),
    location: cleanUntrustedField(lead.person?.location ?? company?.location ?? company?.country),
  };
}

function searchesOf(subscriptions: readonly ProductQueryWithQuery[], isPlanning: boolean) {
  const enabled = new Set(signalSources.enabled());
  const queries = liveOf(subscriptions)
    .map(({ query }) => query)
    .filter(({ source }) => enabled.has(source));

  return {
    done: queries.filter(({ lastRunAt }) => lastRunAt !== null).length,
    planning: isPlanning,
    sources: [...new Set(queries.map(({ source }) => source))].toSorted(),
    total: queries.length,
  };
}

export class LeadPreviewService {
  public async find(organizationId: string): Promise<LeadPreviewDto | null> {
    const product = await findFirstCampaignProduct(organizationId);

    if (product === null || product.previewEndsAt === null) {
      return null;
    }

    const { campaignId, id: productId, previewEndsAt } = product;
    const [firstLeads, hidden, subscriptions, counts] = await Promise.all([
      firstLeadsOf(product),
      repositories.lead.listHidden(productId),
      repositories.productQuery.listByCampaignId(campaignId),
      repositories.signalGrade.countByCampaignId({
        campaignId,
        minScore: engineConstants.leadScoreThreshold,
      }),
    ]);
    const now = new Date();
    const [grades, companies] = await Promise.all([
      repositories.signalGrade.listShownByLeads(firstLeads),
      companiesOf(firstLeads),
    ]);
    const gradesOf = Map.groupBy(grades, ({ leadId }) => leadId);
    const leads = firstLeads.map((lead, place) => ({
      ...toPreviewLead(
        { company: companies.get(lead.id), grades: gradesOf.get(lead.id) ?? [], lead },
        product,
      ),
      listedAt: listedAtOf(lead, place, hidden),
    }));
    const isPlanning = isPlanningPreview(product, now);
    const searches = searchesOf(subscriptions, isPlanning);
    const status = previewStatusOf({
      grades: counts,
      isPlanning,
      leads,
      now,
      searches,
      startedAt: previewStartOf(previewEndsAt),
    });

    return {
      status,
      leads: leads
        .filter((lead) => !lead.isMismatch && !isBeingLookedUp(lead, now))
        .map((lead) => toPreviewLeadDto(lead, product.rows.campaign)),
      photosPending: leads.some((lead) => isPhotoPending(lead, now)),
      posts: { found: counts.found, read: counts.graded },
      retryAt:
        status === "failed" && subscriptions.length === 0 ? previewEndsAt.toISOString() : null,
      searches,
    };
  }

  public async assertInPreview(organizationId: string, leadId: string): Promise<void> {
    const product = await findFirstCampaignProduct(organizationId);
    const leads =
      product === null || product.previewEndsAt === null ? [] : await firstLeadsOf(product);

    if (!leads.some(({ id }) => id === leadId)) {
      throw new OrganizationAccessRestrictedError(organizationId);
    }
  }
}
