import {
  type CampaignProduct,
  type LeadGrade,
  type LeadPlace,
  LeadStatus,
  type LeadUpdate,
  type LeadWithContext,
  repositories,
} from "@huglead/db";
import { companiesOf, judgedFactsOf } from "../enrichment/company.js";
import { isCopiedPost, ownSignals } from "../grading/copied-posts.js";
import { countLead } from "../grading/count-lead.js";
import { decidedLeadsOf, learnFrom } from "../grading/rejection-lessons.js";
import { weighGrades } from "../grading/weigh-grades.js";
import { isRuledOut, withLinkedInNames } from "./employer.js";
import { isFitting } from "./mismatch.js";
import { findNewEmployer, findWorthLookingUp } from "./new-employer.js";
import { findSettledProduct } from "./settle-targeting.js";
import { hasLittleKarma, isThrowaway, withProvenKarma } from "./throwaway.js";

const PLACE_TRIES = 3;
const NO_DRAFT = {
  channel: null,
  channelReason: null,
  draftFailedAt: null,
  draftRequestedAt: null,
  messages: {},
} satisfies LeadUpdate;

interface Candidate {
  grades: readonly LeadGrade[];
  place: LeadPlace;
  product: CampaignProduct;
}

interface Ranking {
  fitting?: Candidate;
  ranked: readonly Candidate[];
}

export type Placement = LeadWithContext | "fitting" | "hidden" | null;

function provenLead(lead: LeadWithContext, linked: readonly LeadGrade[]): LeadWithContext {
  const { person } = lead;
  return person === null
    ? lead
    : { ...lead, person: withProvenKarma(person, ownSignals(lead, linked)) };
}

export async function findProvenLead(leadId: string): Promise<LeadWithContext | null> {
  const lead = await repositories.lead.findById(leadId);

  return lead === null || lead.person === null || !hasLittleKarma(lead.person)
    ? lead
    : provenLead(lead, await repositories.signalGrade.listByLeadIds([leadId]));
}

function isThrowawayPost({ person }: LeadWithContext, { signal }: LeadGrade): boolean {
  return isThrowaway({ person, topSignal: signal });
}

function placeIn(
  campaignId: string,
  lead: LeadWithContext,
  [best]: readonly LeadGrade[],
): LeadPlace | null {
  const place =
    best === undefined || best.score === null
      ? null
      : { campaignId, topScore: best.score, topSignalId: best.signalId };
  const isCurrent = campaignId === lead.campaignId;
  const isBetter = best !== undefined && isThrowaway(lead) && !isThrowawayPost(lead, best);

  return isCurrent && (place === null || !isBetter)
    ? { campaignId, topScore: lead.topScore, topSignalId: lead.topSignalId }
    : place;
}

function gradesIn(
  campaignId: string,
  lead: LeadWithContext,
  linked: readonly LeadGrade[],
): LeadGrade[] {
  const shownId = campaignId === lead.campaignId ? lead.topSignalId : null;
  const own = linked.filter(
    (grade) =>
      grade.campaignId === campaignId &&
      (grade.signalId === shownId || !isCopiedPost(grade, lead, linked)),
  );

  const kept = own.filter((grade) => !isThrowawayPost(lead, grade));
  return kept.length === 0 ? own : kept;
}

function placedIn(
  lead: LeadWithContext,
  { grades, place }: Pick<Candidate, "grades" | "place">,
): LeadWithContext {
  const { topSignalId } = place;
  const top = grades.find(({ signalId }) => signalId === topSignalId)?.signal ?? lead.topSignal;

  return { ...lead, ...place, topSignal: top?.id === topSignalId ? top : null };
}

function leadIn(
  campaignId: string,
  lead: LeadWithContext,
  linked: readonly LeadGrade[],
): LeadWithContext | null {
  const grades = gradesIn(campaignId, lead, linked);
  const place = placeIn(campaignId, lead, grades);

  return place === null ? null : placedIn(lead, { grades, place });
}

export async function leadsIn(
  campaignId: string,
  leads: readonly LeadWithContext[],
): Promise<LeadWithContext[]> {
  const grades = await repositories.signalGrade.listByLeadIds(leads.map(({ id }) => id));
  const byLead = Map.groupBy(grades, ({ leadId }) => leadId);

  return leads.flatMap((lead) => {
    const linked = byLead.get(lead.id) ?? [];
    return leadIn(campaignId, provenLead(lead, linked), linked) ?? [];
  });
}

export async function candidatesOf(lead: LeadWithContext): Promise<Candidate[]> {
  const { campaignId: current, id, productId } = lead;
  const linked = await repositories.signalGrade.listByLeadIds([id]);
  const candidates = await Promise.all(
    [...new Set([current, ...linked.map(({ campaignId }) => campaignId)])].map(
      async (campaignId) => {
        const grades = gradesIn(campaignId, lead, linked);
        const place = placeIn(campaignId, lead, grades);
        const product = await findSettledProduct({ campaignId, productId });

        return place === null || product === null
          ? []
          : [{ grades, place, product: await withLinkedInNames(product) }];
      },
    ),
  );

  return candidates.flat();
}

function bestPlace(place: LeadPlace, grades: readonly LeadGrade[]): LeadPlace {
  const shown = grades.find(({ signalId }) => signalId === place.topSignalId);
  const topScore = shown?.score ?? place.topScore;
  const [best] = grades;

  return best === undefined || best.score === null || best.score <= topScore
    ? { ...place, topScore }
    : { ...place, topScore: best.score, topSignalId: best.signalId };
}

async function weighed(lead: LeadWithContext, candidate: Candidate): Promise<Candidate> {
  const { grades, place, product } = candidate;
  const learned = await learnFrom(product, await decidedLeadsOf(place.campaignId));
  const lighter = learned.lessons.length === 0 ? grades : await weighGrades(lead, grades, learned);

  return { ...candidate, place: bestPlace(place, lighter) };
}

async function fittingOf(
  lead: LeadWithContext,
  candidates: readonly Candidate[],
): Promise<Candidate | undefined> {
  const placed = candidates.map((candidate) => ({
    ...placedIn(lead, candidate),
    candidate,
    id: candidate.place.campaignId,
  }));
  const companies = await companiesOf(placed);
  const looked = placed.map(({ candidate, ...shown }) => ({
    candidate,
    facts: judgedFactsOf(shown, companies.get(shown.id)),
  }));

  return looked.some(({ candidate, facts }) => isRuledOut(facts.employer, candidate.product))
    ? undefined
    : looked.find(({ candidate, facts }) => isFitting(facts, candidate.product))?.candidate;
}

async function employerToLookUp(
  lead: LeadWithContext,
  { fitting, ranked }: Ranking,
  lookedUp: readonly LeadWithContext[] | undefined,
): Promise<LeadWithContext | undefined> {
  if (lookedUp === undefined) {
    return undefined;
  }

  const asked = lookedUp.map(({ topSignal }) => ({ ...lead, topSignal }));
  const shown = (fitting === undefined ? ranked : [fitting]).map((candidate) => ({
    lead: placedIn(lead, candidate),
    product: candidate.product,
  }));

  return fitting === undefined ? findWorthLookingUp(shown, asked) : findNewEmployer(shown, asked);
}

export async function placeLead(
  leadId: string,
  whenFitting: LeadUpdate,
  lookedUp?: readonly LeadWithContext[],
): Promise<Placement> {
  let seen: LeadWithContext | null = null;

  for (let attempt = 0; attempt < PLACE_TRIES; attempt += 1) {
    const lead: LeadWithContext | null = await findProvenLead(leadId);
    const { hidden, new: waiting } = LeadStatus;

    if (lead?.status !== waiting || (seen !== null && seen.campaignId !== lead.campaignId)) {
      return null;
    }

    const candidates = await Promise.all(
      (await candidatesOf(lead)).map((candidate) => weighed(lead, candidate)),
    );
    const ranked = candidates.toSorted((left, right) => right.place.topScore - left.place.topScore);
    const fitting = await fittingOf(lead, ranked);
    const withDraft = ranked.find(
      ({ place }) => Object.keys(lead.messages).length > 0 && place.campaignId === lead.campaignId,
    );
    const chosen = fitting ?? withDraft ?? ranked[0];

    if (chosen === undefined) {
      return null;
    }

    const placed = placedIn(lead, chosen);
    const unasked = await employerToLookUp(lead, { fitting, ranked }, lookedUp);

    if (unasked !== undefined) {
      return unasked;
    }

    const { place } = chosen;
    const isShown = fitting !== undefined || (await repositories.lead.isApproached(leadId));
    const isSamePost =
      place.campaignId === lead.campaignId && place.topSignalId === lead.topSignalId;
    const isWritten = await repositories.lead.updateIfPlaceUnchanged(
      { ...lead, statuses: [waiting] },
      {
        ...place,
        ...(isSamePost ? {} : { keysAt: null, ...NO_DRAFT }),
        ...(isShown ? whenFitting : { status: hidden }),
      },
    );
    seen = isWritten ? null : lead;

    if (!isWritten) {
      continue;
    }

    const { campaignId, topSignalId: signalId } = place;
    await countLead({ campaignId, leadId, signalId }, new Date());

    if (isShown) {
      return "fitting";
    }

    const others = await candidatesOf(placed);

    if (
      (await fittingOf(placed, others)) === undefined &&
      (await employerToLookUp(placed, { ranked: others }, lookedUp)) === undefined
    ) {
      return "hidden";
    }

    if (!(await repositories.lead.updateIfStatus(leadId, [hidden], { status: waiting }))) {
      return null;
    }
  }

  throw new Error(`Lead ${leadId} kept changing`);
}
