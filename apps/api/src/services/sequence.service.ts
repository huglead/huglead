import {
  type CampaignSequence,
  repositories,
  SendingAccountStatus,
  type SequenceChangeCreate,
  type SequenceCount,
} from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import type {
  SequenceDto,
  SequencePeopleDto,
  SequenceStep,
  SequenceSummaryDto,
} from "@huglead/shared/dtos";
import {
  channelsOf,
  channelsOfTypes,
  displacedSteps,
  sequenceProblems,
  templateSteps,
  walkSequence,
} from "@huglead/shared/sequence";
import type {
  ChangeSequenceBody,
  PickSequenceBody,
  SequenceStatusBody,
  SequenceVersionBody,
  StartSequenceBody,
} from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { reportFailure } from "../engine/report-failure.js";
import { runSequenceNow } from "../engine/sequences/run-sequences.js";
import { runInBackground } from "../lib/background.js";
import { findOwnCampaign } from "./campaign.service.js";
import { heldChannelsOf } from "./held-channels.js";
import { sequenceLeadsOf } from "./sequence-leads.js";

interface SequenceOwner {
  campaignId: string;
  organizationId: string;
}

interface SequenceAuthor extends SequenceOwner {
  userId: string;
}

type SequencePick = PickSequenceBody & SequenceAuthor;
type SequenceEdit = ChangeSequenceBody & SequenceAuthor;
type SequenceStart = SequenceAuthor & StartSequenceBody;
type SequenceSwitch = SequenceAuthor & SequenceStatusBody;
export type SequenceStepBack = SequenceOwner & SequenceVersionBody;

const NOBODY_YET = { accepted: 0, contacted: 0, invited: 0, leads: 0, replied: 0 };
const UNDO_LIMIT = 100;

function peopleOf(rows: readonly SequenceCount[]): SequencePeopleDto {
  const countsAt = (place: SequenceCount["place"]) =>
    Object.fromEntries(
      rows.filter((row) => row.place === place).map(({ count, id }) => [id, count] as const),
    );
  const sumOf = (places: ReadonlyArray<SequenceCount["place"]>) =>
    rows.filter(({ place }) => places.includes(place)).reduce((sum, { count }) => sum + count, 0);

  return {
    all: sumOf(["end", "step", "stopped"]),
    stopped: sumOf(["stopped"]),
    steps: countsAt("step"),
    ends: countsAt("end"),
    accepted: countsAt("accepted"),
    declined: countsAt("declined"),
  };
}

function conflict(message: string): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message });
}

function notFound(): HTTPException {
  return new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
}

function isDraft({ status }: CampaignSequence): boolean {
  return status === "draft";
}

function isOpenToChanges(sequence: CampaignSequence): boolean {
  return isDraft(sequence) || sequence.isEditing;
}

function isHalted({ status }: CampaignSequence): boolean {
  return status !== "running";
}

async function findSequence(
  { campaignId, organizationId }: SequenceOwner,
  isFree: (sequence: CampaignSequence) => boolean,
): Promise<CampaignSequence | null> {
  await findOwnCampaign(organizationId, campaignId);
  const sequence = await repositories.campaignSequence.findByCampaignId(campaignId);

  if (sequence !== null && !isFree(sequence)) {
    throw conflict(errors.SEQUENCE_STARTED);
  }

  return sequence;
}

async function requireSequence(
  seen: SequenceStepBack,
  isFree: (sequence: CampaignSequence) => boolean,
): Promise<CampaignSequence> {
  const sequence = await findSequence(seen, isFree);

  if (sequence === null) {
    throw notFound();
  }

  if (sequence.version !== seen.version) {
    throw conflict(errors.SEQUENCE_CHANGED);
  }

  return sequence;
}

async function requireAccounts(
  { organizationId, userId }: SequenceAuthor,
  steps: readonly SequenceStep[],
): Promise<void> {
  const accounts = await repositories.sendingAccount.listConnected({ organizationId, userId });
  const running = accounts.filter(({ status }) => status === SendingAccountStatus.running);

  if (!channelsOf(steps).every((channel) => running.some(({ kind }) => kind === channel))) {
    throw conflict(errors.SEQUENCE_ACCOUNTS_NEEDED);
  }
}

/** The steps that undo or redo would move, or `null` when there is nothing to go to any more. */
async function displacedBy(
  changeId: string | null,
  steps: readonly SequenceStep[],
): Promise<string[] | null> {
  const next = changeId === null ? null : await repositories.sequenceChange.findSteps(changeId);
  return next === null ? null : displacedSteps(steps, next);
}

/** While a started sequence is edited, a step that leads came to never moves. */
async function limitsOfEdit(
  campaignId: string,
  { isEditing, nextId, previousId, steps }: CampaignSequence,
): Promise<Pick<SequenceDto, "canRedo" | "canUndo" | "passed">> {
  if (!isEditing) {
    return { canRedo: nextId !== null, canUndo: previousId !== null, passed: [] };
  }

  const ids = walkSequence(steps).map(({ step }) => step.id);
  const passed = await repositories.campaignSequence.listPassed(campaignId, ids);
  const [redone, undone] = await Promise.all([
    displacedBy(nextId, steps),
    displacedBy(previousId, steps),
  ]);
  const keepsPassed = (displaced: string[] | null) =>
    displaced !== null && !displaced.some((id) => passed.includes(id));

  return { canRedo: keepsPassed(redone), canUndo: keepsPassed(undone), passed };
}

async function describeSequence({
  campaignId,
  organizationId,
}: SequenceOwner): Promise<SequenceDto | null> {
  const [sequence, leads, newLeads, people, accounts] = await Promise.all([
    repositories.campaignSequence.findByCampaignId(campaignId),
    sequenceLeadsOf(organizationId, campaignId),
    repositories.sequenceLead.countNew(campaignId),
    repositories.sequencePeople.count(campaignId),
    repositories.sendingAccount.listConnected({ organizationId }),
  ]);

  if (sequence === null) {
    return null;
  }

  const { isEditing, sender, status, steps, version } = sequence;

  return {
    ...(await limitsOfEdit(campaignId, sequence)),
    isEditing,
    leads,
    newLeads,
    people: peopleOf(people),
    sender,
    status,
    steps,
    version,
    ...heldChannelsOf(channelsOf(steps), sender?.id ?? null, accounts),
  };
}

async function describeSaved(owner: SequenceOwner): Promise<SequenceDto> {
  const sequence = await describeSequence(owner);

  if (sequence === null) {
    throw notFound();
  }

  return sequence;
}

async function saveChange(
  change: SequenceChangeCreate,
  { steps, version }: Pick<CampaignSequence, "steps" | "version">,
): Promise<void> {
  const { campaignSequence, sequenceChange } = repositories;
  const { campaignId } = change;
  const displaced = displacedSteps(steps, change.steps);
  const changeId = await sequenceChange.create(change);
  const isSaved = await (version === 0
    ? campaignSequence.create({ campaignId, changeId })
    : campaignSequence.moveTo({ campaignId, changeId, displaced, version }));

  if (!isSaved) {
    await sequenceChange.deleteUnused(changeId);
    throw conflict(errors.SEQUENCE_CHANGED);
  }
}

export class SequenceService {
  public async listOfOrganization(organizationId: string): Promise<SequenceSummaryDto[]> {
    const [outlines, accounts, numbers] = await Promise.all([
      repositories.campaignSequence.listOutlinesOfOrganization(organizationId),
      repositories.sendingAccount.listConnected({ organizationId }),
      repositories.sequencePeople.listNumbers(organizationId),
    ]);
    const numbersOf = new Map(
      numbers.map(({ campaignId, ...ofCampaign }) => [campaignId, ofCampaign]),
    );

    return outlines.map(({ campaignId, isEditing, senderId, status, stepTypes }) => {
      const channels = channelsOfTypes(stepTypes);

      return {
        campaignId,
        channels,
        isEditing,
        numbers: numbersOf.get(campaignId) ?? NOBODY_YET,
        status,
        ...heldChannelsOf(channels, senderId, accounts),
      };
    });
  }

  public async read(organizationId: string, campaignId: string): Promise<SequenceDto | null> {
    await findOwnCampaign(organizationId, campaignId);
    return describeSequence({ campaignId, organizationId });
  }

  public async pick(pick: SequencePick): Promise<SequenceDto> {
    const { campaignId, template, userId, version } = pick;
    const current = await findSequence(pick, isDraft);

    if (current?.template !== template) {
      await saveChange(
        {
          campaignId,
          createdById: userId,
          previousId: current?.changeId ?? null,
          steps: templateSteps(template),
          template,
        },
        { steps: current?.steps ?? [], version },
      );
    }

    return describeSaved(pick);
  }

  public async change(edit: SequenceEdit): Promise<SequenceDto> {
    const { campaignId, steps, userId } = edit;
    const current = await requireSequence(edit, isOpenToChanges);
    const { changeId: previousId, template } = current;
    await saveChange({ campaignId, createdById: userId, previousId, steps, template }, current);
    runInBackground(
      repositories.sequenceChange.deleteUnreachable({ campaignId, undoLimit: UNDO_LIMIT }),
      { campaignId, phase: "sequence_history" },
    );

    return describeSaved(edit);
  }

  public async undo(step: SequenceStepBack): Promise<SequenceDto> {
    const { previousId, steps } = await requireSequence(step, isOpenToChanges);
    return this.travel(step, previousId, steps);
  }

  public async redo(step: SequenceStepBack): Promise<SequenceDto> {
    const { nextId, steps } = await requireSequence(step, isOpenToChanges);
    return this.travel(step, nextId, steps);
  }

  public async start(start: SequenceStart): Promise<SequenceDto> {
    const { campaignId, organizationId, timeZone, userId, version } = start;
    const { steps } = await requireSequence(start, isHalted);

    const { longest } = await sequenceLeadsOf(organizationId, campaignId);

    if (sequenceProblems(steps, longest).length > 0) {
      throw conflict(errors.SEQUENCE_HAS_PROBLEMS);
    }

    await requireAccounts(start, steps);

    const isStarted = await repositories.campaignSequence.start({
      campaignId,
      senderId: userId,
      startedAt: new Date(),
      timeZone,
      version,
    });

    if (!isStarted) {
      throw conflict(errors.SEQUENCE_CHANGED);
    }

    return this.runAndDescribe(start);
  }

  public async switchTo(change: SequenceSwitch): Promise<SequenceDto> {
    const { campaignId, organizationId, status } = change;
    await findOwnCampaign(organizationId, campaignId);
    const isSwitched = await (status === "paused"
      ? repositories.campaignSequence.pause(campaignId)
      : this.resume(change));

    if (!isSwitched) {
      throw conflict(errors.SEQUENCE_CHANGED);
    }

    return this.runAndDescribe(change);
  }

  /** Goes on from the accounts of its own sender. Anybody else has to start it from theirs. */
  private async resume(author: SequenceAuthor): Promise<boolean> {
    const { campaignId, userId: senderId } = author;
    const sequence = await repositories.campaignSequence.findByCampaignId(campaignId);

    if (sequence?.sender?.id !== senderId) {
      return false;
    }

    await requireAccounts(author, sequence.steps);

    return repositories.campaignSequence.resume({ campaignId, senderId });
  }

  private async runAndDescribe(owner: SequenceOwner): Promise<SequenceDto> {
    const { campaignId } = owner;
    await reportFailure("sequence_run_now", async () => runSequenceNow(campaignId), {
      campaignId,
    });

    return describeSaved(owner);
  }

  private async travel(
    step: SequenceStepBack,
    changeId: string | null,
    steps: readonly SequenceStep[],
  ): Promise<SequenceDto> {
    const { campaignId, version } = step;

    if (changeId !== null) {
      const displaced = await displacedBy(changeId, steps);
      const isMoved =
        displaced !== null &&
        (await repositories.campaignSequence.moveTo({ campaignId, changeId, displaced, version }));

      if (!isMoved) {
        throw conflict(errors.SEQUENCE_CHANGED);
      }
    }

    return describeSaved(step);
  }
}
