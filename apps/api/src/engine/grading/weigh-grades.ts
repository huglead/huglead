import {
  type LeadGrade,
  LeadStatus,
  type LeadWithContext,
  repositories,
  type Signal,
  type SignalGradeWithSignal,
} from "@huglead/db";
import { withoutGuessedPerson } from "../enrichment/company.js";
import { factsOf, factsOfAuthors } from "./known-facts.js";
import { type JudgedSignal, leadScore } from "./lead-score.js";
import { fitLossFor, type RejectionLessons } from "./rejection-lessons.js";

export const LIKE_REJECTED = "like_rejected";

interface Weighing {
  fitLoss: number;
  gradedAt: Date;
}

type ScoredLeadGrade = LeadGrade & { score: number };

interface WeighedGrade {
  filterReason: string | null;
  score: number;
}

export function weighedGrade(
  judged: JudgedSignal,
  signal: Signal,
  { fitLoss, gradedAt }: Weighing,
): WeighedGrade {
  const unweighed = leadScore(judged, signal, gradedAt);
  const score = leadScore({ ...judged, fit: Math.max(judged.fit - fitLoss, 0) }, signal, gradedAt);

  return { filterReason: score < unweighed ? LIKE_REJECTED : null, score };
}

export async function fitLossesOf(
  signals: readonly Signal[],
  learned: RejectionLessons,
): Promise<Map<string, number>> {
  if (learned.lessons.length === 0) {
    return new Map();
  }

  const facts = await factsOfAuthors(signals);
  return new Map([...facts].map(([id, known]) => [id, fitLossFor(known, learned)]));
}

export function weighedAgain(
  { filterReason, fit, gradedAt, intent, score, signal }: SignalGradeWithSignal,
  fitLoss: number,
): WeighedGrade | null {
  if (fit === null || gradedAt === null || intent === null) {
    return null;
  }

  const weighed = weighedGrade({ company: null, fit, intent }, signal, { fitLoss, gradedAt });
  const isSame = weighed.score === score && weighed.filterReason === filterReason;

  return isSame ? null : weighed;
}

async function weighAgain(grade: SignalGradeWithSignal, fitLoss: number): Promise<number | null> {
  const weighed = weighedAgain(grade, fitLoss);

  if (weighed === null) {
    return grade.score;
  }

  await repositories.signalGrade.reweigh(grade.id, weighed);
  return weighed.score;
}

function isScored(grade: LeadGrade): grade is ScoredLeadGrade {
  return grade.score !== null;
}

export async function weighGrades(
  lead: LeadWithContext,
  grades: readonly LeadGrade[],
  learned: RejectionLessons,
): Promise<ScoredLeadGrade[]> {
  const facts = await factsOf([withoutGuessedPerson(lead)]);
  const fitLoss = Math.max(0, ...Array.from(facts.values(), (known) => fitLossFor(known, learned)));
  const weighed = await Promise.all(
    grades.map(async (grade) => ({ ...grade, score: await weighAgain(grade, fitLoss) })),
  );

  return weighed.filter(isScored).toSorted((left, right) => right.score - left.score);
}

export async function weighLead(
  lead: LeadWithContext,
  campaignId: string,
  learned: RejectionLessons,
): Promise<void> {
  const grades = await repositories.signalGrade.listByLeadIds([lead.id]);
  const ofCampaign = grades.filter((grade) => grade.campaignId === campaignId);
  const [best] = await weighGrades(lead, ofCampaign, learned);

  if (best !== undefined && lead.campaignId === campaignId && best.score !== lead.topScore) {
    await repositories.lead.updateIfPlaceUnchanged(
      { ...lead, statuses: Object.values(LeadStatus) },
      { topScore: best.score },
    );
  }
}
