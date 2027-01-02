import { settledValue } from "@huglead/async-utils";
import {
  LeadEventType,
  LeadStatus,
  type LeadText,
  repositories,
  type ScoredGradeWithSignal,
} from "@huglead/db";
import { unlessLicensedAccount } from "../../lib/account-license.js";
import { engineConstants } from "../constants.js";
import { enqueueAll } from "../enqueue.js";
import { accountLeadLimit } from "../lead-limit.js";
import {
  authorProfileUrlOf,
  isRedditPerson,
  personKey,
  removedAuthorsOf,
  removePerson,
} from "../person.js";
import { isUnderEmployeePost } from "../sources/engagement.js";
import { takeBackThrowaway } from "../targeting/hidden-leads.js";
import { inTurnOf, leadsByPost, postKeyOf } from "./copied-posts.js";
import { countLead } from "./count-lead.js";
import { canHaveOtherKey, knownPersonKey } from "./known-lead.js";

interface CreateLeadsInput {
  campaignId: string;
  now: Date;
  productId: string;
  signalIds: readonly string[];
}

type MakeLeadsInput = Omit<CreateLeadsInput, "signalIds">;

interface GradedLead {
  countsHere: boolean;
  grade: ScoredGradeWithSignal;
  isCopy: boolean;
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

async function upsertLead(
  grade: ScoredGradeWithSignal,
  { campaignId }: MakeLeadsInput,
): Promise<GradedLead | null> {
  const { productId, score, signal, organizationId } = grade;
  const upserted = await repositories.lead.upsertForPerson({
    accountLimit: await unlessLicensedAccount(organizationId, accountLeadLimit()),
    campaignId,
    personKey: await knownPersonKey(productId, signal),
    productId,
    organizationId,
    topScore: score,
    topSignalId: signal.id,
  });

  if (upserted === null) {
    return null;
  }

  const { created, lead, moved } = upserted;
  const { id: leadId } = lead;

  if (created) {
    await repositories.leadEvent.append({ leadId, organizationId, type: LeadEventType.created });
  }

  return {
    countsHere: created || moved || lead.campaignId === campaignId,
    grade,
    isCopy: false,
    isNew: lead.status === LeadStatus.new,
    leadId,
  };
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
    const isCopy =
      known !== undefined &&
      known.personKey !== personKey(signal) &&
      known.personKey !== (await knownPersonKey(productId, signal));
    const graded = isCopy
      ? { countsHere: false, grade, isCopy, isNew: false, leadId: known.leadId }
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

async function takeHiddenMeanwhile(
  graded: readonly GradedLead[],
  { campaignId }: MakeLeadsInput,
): Promise<GradedLead[]> {
  const own = graded.filter(({ isCopy }) => !isCopy);
  const [best] = own.toSorted((left, right) => right.grade.score - left.grade.score);

  if (best === undefined) {
    return [];
  }

  const { grade, leadId } = best;
  const place = { campaignId, topScore: grade.score, topSignalId: grade.signalId };

  const isTaken =
    (await repositories.lead.moveToCampaign(leadId, place)) ||
    (isRedditPerson(personKey(grade.signal)) &&
      (await takeBackThrowaway(leadId, {
        campaignId,
        gradeIds: own.map(({ grade: { id } }) => id),
      })));

  return isTaken ? [best] : [];
}

function postsToCount(graded: readonly GradedLead[]): GradedLead[] {
  const here = graded.filter(({ countsHere }) => countsHere);
  const ofPage = here.find(({ grade }) => !isUnderEmployeePost(grade.signal));

  return [...new Set([...here.slice(0, 1), ...(ofPage === undefined ? [] : [ofPage])])];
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

  const taken = await Promise.all(
    Array.from(byLead.values(), (graded) => takeHiddenMeanwhile(graded, input)),
  );
  await enqueueAll(taken.flat().map(({ leadId }) => ({ type: "lead.enrich", leadId })));

  const found = [...Array.from(byLead.values(), postsToCount), ...taken];
  await Promise.all(
    found.map(async (posts) => {
      for (const {
        grade: { signalId },
        leadId,
      } of posts) {
        await countLead({ campaignId: input.campaignId, leadId, signalId }, input.now);
      }
    }),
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
  const needsTurn = hasPost(wanted) || wanted.some(({ signal }) => canHaveOtherKey(signal));

  await (needsTurn ? inTurnOf(productId, make) : make());
}
