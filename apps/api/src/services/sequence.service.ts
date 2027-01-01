import {
  type CampaignSequence,
  repositories,
  SendingAccountStatus,
  type SequenceChangeCreate,
  type SequenceCount,
} from "@huglead/db";
import { type ErrorCode, errors, httpStatus } from "@huglead/shared/constants";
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
import { takeSteps } from "../engine/sequences/take-steps.js";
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

/** Why something can't be done to a sequence as it is, or `null`. */
type Obstacle = (sequence: CampaignSequence) => ErrorCode | null;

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

function conflict(message: ErrorCode): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message });
}

function notFound(): HTTPException {
  return new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
}

const unlessDraft: Obstacle = ({ status }) => (status === "draft" ? null : errors.SEQUENCE_STARTED);

const unlessOpenToChanges: Obstacle = (sequence) =>
  sequence.isEditing ? null : unlessDraft(sequence);

const unlessHalted: Obstacle = ({ isEditing, status }) => {
  if (isEditing) {
    return errors.SEQUENCE_EDITING;
  }

  return status === "running" ? errors.SEQUENCE_STARTED : null;
};

const unlessStarted: Obstacle = ({ status }) =>
  status === "draft" ? errors.SEQUENCE_NOT_STARTED : null;

/** When an edit is over, somebody else was done with it, unless the steps are edited again. */
const unlessEditedAgain: Obstacle = ({ isEditing }) => (isEditing ? errors.SEQUENCE_CHANGED : null);

async function findSequence(
  { campaignId, organizationId }: SequenceOwner,
  obstacle: Obstacle,
): Promise<CampaignSequence | null> {
  await findOwnCampaign(organizationId, campaignId);
  const sequence = await repositories.campaignSequence.findByCampaignId(campaignId);
  const reason = sequence === null ? null : obstacle(sequence);

  if (reason !== null) {
    throw conflict(reason);
  }

  return sequence;
}

async function requireSequence(
  owner: SequenceOwner,
  obstacle: Obstacle,
): Promise<CampaignSequence> {
  const sequence = await findSequence(owner, obstacle);

  if (sequence === null) {
    throw notFound();
  }

  return sequence;
}

async function requireSeen(seen: SequenceStepBack, obstacle: Obstacle): Promise<CampaignSequence> {
  const sequence = await requireSequence(seen, obstacle);

  if (sequence.version !== seen.version) {
    throw conflict(errors.SEQUENCE_CHANGED);
  }

  return sequence;
}

async function requireNoProblems(
  { campaignId, organizationId }: SequenceOwner,
  steps: readonly SequenceStep[],
): Promise<void> {
  const { longest } = await sequenceLeadsOf(organizationId, campaignId);

  if (sequenceProblems(steps, longest).length > 0) {
    throw conflict(errors.SEQUENCE_HAS_PROBLEMS);
  }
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
): Promise<boolean> {
  const { campaignSequence, sequenceChange } = repositories;
  const { campaignId } = change;
  const displaced = displacedSteps(steps, change.steps);
  const changeId = await sequenceChange.create(change);
  const isSaved = await (version === 0
    ? campaignSequence.create({ campaignId, changeId })
    : campaignSequence.moveTo({ campaignId, changeId, displaced, version }));

  if (!isSaved) {
    await sequenceChange.deleteUnused(changeId);
  }

  return isSaved;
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
    const current = await findSequence(pick, unlessDraft);

    if (current?.template !== template) {
      const isSaved = await saveChange(
        {
          campaignId,
          createdById: userId,
          previousId: current?.changeId ?? null,
          steps: templateSteps(template),
          template,
        },
        { steps: current?.steps ?? [], version },
      );

      if (!isSaved) {
        await findSequence(pick, unlessDraft);
        throw conflict(errors.SEQUENCE_CHANGED);
      }
    }

    return describeSaved(pick);
  }

  public async change(edit: SequenceEdit): Promise<SequenceDto> {
    const { campaignId, steps, userId } = edit;
    const current = await requireSeen(edit, unlessOpenToChanges);
    const { changeId: previousId, template } = current;
    const change = { campaignId, createdById: userId, previousId, steps, template };

    if (!(await saveChange(change, current))) {
      await requireSeen(edit, unlessOpenToChanges);
      throw conflict(errors.SEQUENCE_STEP_PASSED);
    }

    runInBackground(
      repositories.sequenceChange.deleteUnreachable({ campaignId, undoLimit: UNDO_LIMIT }),
      { campaignId, phase: "sequence_history" },
    );

    return describeSaved(edit);
  }

  public async undo(step: SequenceStepBack): Promise<SequenceDto> {
    const { previousId, steps } = await requireSeen(step, unlessOpenToChanges);
    return this.travel(step, previousId, steps);
  }

  public async redo(step: SequenceStepBack): Promise<SequenceDto> {
    const { nextId, steps } = await requireSeen(step, unlessOpenToChanges);
    return this.travel(step, nextId, steps);
  }

  public async start(start: SequenceStart): Promise<SequenceDto> {
    const { campaignId, timeZone, userId, version } = start;
    const { steps } = await requireSeen(start, unlessHalted);
    await requireNoProblems(start, steps);
    await requireAccounts(start, steps);

    const isStarted = await repositories.campaignSequence.start({
      campaignId,
      senderId: userId,
      startedAt: new Date(),
      timeZone,
      version,
    });

    if (!isStarted) {
      await requireSeen(start, unlessHalted);
      throw conflict(errors.SEQUENCE_CHANGED);
    }

    return this.runAndDescribe(start);
  }

  public async switchTo(change: SequenceSwitch): Promise<SequenceDto> {
    const sequence = await requireSequence(change, unlessStarted);

    if (change.status === "paused") {
      await repositories.campaignSequence.pause(change.campaignId);
    } else {
      await this.resume(change, sequence);
    }

    return this.runAndDescribe(change);
  }

  /** From now on nobody goes on, until somebody is done. Whoever comes second edits the same. */
  public async edit(owner: SequenceOwner): Promise<SequenceDto> {
    await requireSequence(owner, unlessStarted);
    await repositories.campaignSequence.startEditing(owner.campaignId, new Date());

    return describeSaved(owner);
  }

  /** Takes everybody over to the new steps before the sequence goes on, if it isn't paused. */
  public async done(seen: SequenceStepBack): Promise<SequenceDto> {
    const { campaignId, version } = seen;
    const { changeId, editingSince, steps } = await requireSeen(seen, unlessStarted);

    if (editingSince === null) {
      return describeSaved(seen);
    }

    await requireNoProblems(seen, steps);
    await takeSteps({ campaignId, changeId, steps });
    const edit = { campaignId, changeId, editingSince, version };

    if (!(await repositories.campaignSequence.finishEditing(edit))) {
      await requireSeen(seen, unlessEditedAgain);
    }

    return this.runAndDescribe(seen);
  }

  /** Goes on from the accounts of its own sender. Anybody else has to start it from theirs. */
  private async resume(
    author: SequenceAuthor,
    { sender, steps }: Pick<CampaignSequence, "sender" | "steps">,
  ): Promise<void> {
    const { campaignId, userId: senderId } = author;

    if (sender?.id !== senderId) {
      throw conflict(errors.SEQUENCE_OTHER_SENDER);
    }

    await requireAccounts(author, steps);

    if (!(await repositories.campaignSequence.resume({ campaignId, senderId }))) {
      throw conflict(errors.SEQUENCE_OTHER_SENDER);
    }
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

    if (changeId === null) {
      return describeSaved(step);
    }

    const displaced = await displacedBy(changeId, steps);

    if (displaced === null) {
      throw conflict(errors.SEQUENCE_CHANGED);
    }

    const { campaignSequence } = repositories;

    if (!(await campaignSequence.moveTo({ campaignId, changeId, displaced, version }))) {
      await requireSeen(step, unlessOpenToChanges);
      throw conflict(errors.SEQUENCE_STEP_PASSED);
    }

    return describeSaved(step);
  }
}
