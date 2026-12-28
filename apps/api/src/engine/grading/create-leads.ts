import { settledValue } from "@huglead/async-utils";
import {
  LeadEventType,
  LeadStatus,
  type LeadText,
  repositories,
  type ScoredGradeWithSignal,
} from "@huglead/db";
import { engineConstants } from "../constants.js";
import { enqueueAll } from "../enqueue.js";
import { accountLeadLimit } from "../lead-limit.js";
import { authorProfileUrlOf, personKey, removedAuthorsOf, removePerson } from "../person.js";
import { inTurnOf, leadsByPost, postKeyOf } from "./copied-posts.js";
import { knownPersonKey } from "./known-lead.js";

interface CreateLeadsInput {
  campaignId: string;
  now: Date;
  productId: string;
  signalIds: readonly string[];
}

type MakeLeadsInput = Omit<CreateLeadsInput, "signalIds">;

interface GradedLead {
  grade: ScoredGradeWithSignal;
  isNew: boolean;
  leadId: string;
}

function oldestFirst(left: ScoredGradeWithSignal, right: ScoredGradeWithSignal): number {
  return left.signal.postedAt.getTime() - right.signal.postedAt.getTime();
}

function isBy({ signal }: ScoredGradeWithSignal, authors: ReadonlySet<string>): boolean {
  const profileUrl = authorProfileUrlOf(signal);
  return profileUrl !== null && authors.has(profileUrl);
}

async function recordCreated(
  { grade, leadId }: GradedLead,
  { campaignId, now }: MakeLeadsInput,
): Promise<void> {
  const { queryId, organizationId } = grade;

  await repositories.leadEvent.append({
    leadId,
    organizationId,
    type: LeadEventType.created,
  });

  if (queryId !== null) {
    await repositories.signalQuery.recordLead(queryId, now);
    await repositories.productQuery.recordGrades({ campaignId, graded: 0, leads: 1, now, queryId });
  }
}

async function upsertLead(
  grade: ScoredGradeWithSignal,
  input: MakeLeadsInput,
): Promise<GradedLead | null> {
  const { productId, score, signal, organizationId } = grade;
  const upserted = await repositories.lead.upsertForPerson({
    accountLimit: await accountLeadLimit(),
    campaignId: input.campaignId,
    personKey: await knownPersonKey(productId, signal),
    productId,
    organizationId,
    topScore: score,
    topSignalId: signal.id,
  });

  if (upserted === null) {
    return null;
  }

  const { created, lead } = upserted;
  const graded = { grade, isNew: lead.status === LeadStatus.new, leadId: lead.id };

  if (created) {
    await recordCreated(graded, input);
  }

  return graded;
}

function hasPost(grades: readonly ScoredGradeWithSignal[]): boolean {
  return grades.some(({ signal }) => postKeyOf(signal) !== null);
}

async function upsertLeads(
  grades: readonly ScoredGradeWithSignal[],
  input: MakeLeadsInput,
): Promise<GradedLead[]> {
  const { now, productId } = input;
  const upserted: GradedLead[] = [];
  const posted = hasPost(grades) ? await leadsByPost(productId, now) : new Map<string, LeadText>();

  for (const grade of grades.toSorted(oldestFirst)) {
    const { signal } = grade;
    const key = postKeyOf(signal);
    const known = key === null ? undefined : posted.get(key);
    const isCopy = known !== undefined && known.personKey !== personKey(signal);
    const graded = isCopy
      ? { grade, isNew: false, leadId: known.leadId }
      : await upsertLead(grade, input);

    if (graded === null) {
      continue;
    }

    if (key !== null && !isCopy) {
      const { kind, source, text } = signal;
      const { leadId } = graded;
      posted.set(key, { kind, leadId, personKey: personKey(signal), source, text });
    }

    upserted.push(graded);
  }

  return upserted;
}

async function makeLeads(
  wanted: readonly ScoredGradeWithSignal[],
  signals: ReadonlyArray<ScoredGradeWithSignal["signal"]>,
  input: MakeLeadsInput,
): Promise<void> {
  const [upserted] = await Promise.allSettled([upsertLeads(wanted, input)]);
  const removed = await removedAuthorsOf(signals);
  await Promise.all([...removed].map((url) => removePerson(url)));

  const byLead = Map.groupBy(
    settledValue(upserted).filter(({ grade }) => !isBy(grade, removed)),
    ({ leadId }) => leadId,
  );
  const toEnrich = [...byLead].filter(([, graded]) => graded.some(({ isNew }) => isNew));

  await enqueueAll(toEnrich.map(([leadId]) => ({ type: "lead.enrich", leadId })));
  await Promise.all(
    [...byLead].map(([leadId, graded]) =>
      repositories.signalGrade.linkToLead(
        graded.map(({ grade }) => grade.id),
        leadId,
      ),
    ),
  );
}

export async function createLeads({
  campaignId,
  now,
  productId,
  signalIds,
}: CreateLeadsInput): Promise<void> {
  const grades = await repositories.signalGrade.listUnlinked({
    campaignId,
    minScore: engineConstants.leadScoreThreshold,
    productId,
    signalIds,
  });
  const signals = grades.map(({ signal }) => signal);
  const removedBefore = await removedAuthorsOf(signals);
  const wanted = grades.filter((grade) => !isBy(grade, removedBefore));
  const make = async () => makeLeads(wanted, signals, { campaignId, now, productId });

  await (hasPost(wanted) ? inTurnOf(productId, make) : make());
}
