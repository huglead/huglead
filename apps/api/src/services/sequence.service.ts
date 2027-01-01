import {
  type CampaignSequence,
  repositories,
  SendingAccountStatus,
  type SequenceChangeCreate,
  type SequenceCount,
} from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import type { SequenceDto, SequencePeopleDto, SequenceSummaryDto } from "@huglead/shared/dtos";
import {
  channelsOf,
  channelsOfTypes,
  sequenceProblems,
  templateSteps,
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
type SequenceSwitch = SequenceOwner & SequenceStatusBody;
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

async function findDraft({
  campaignId,
  organizationId,
}: SequenceOwner): Promise<CampaignSequence | null> {
  await findOwnCampaign(organizationId, campaignId);
  const sequence = await repositories.campaignSequence.findByCampaignId(campaignId);

  if (sequence !== null && sequence.status !== "draft") {
    throw conflict(errors.SEQUENCE_STARTED);
  }

  return sequence;
}

async function requireDraft(step: SequenceStepBack): Promise<CampaignSequence> {
  const draft = await findDraft(step);

  if (draft === null) {
    throw notFound();
  }

  if (draft.version !== step.version) {
    throw conflict(errors.SEQUENCE_CHANGED);
  }

  return draft;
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

  const { isEditing, nextId, previousId, sender, status, steps, version } = sequence;

  return {
    canRedo: nextId !== null,
    canUndo: previousId !== null,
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

async function saveChange(change: SequenceChangeCreate, version: number): Promise<void> {
  const { campaignSequence, sequenceChange } = repositories;
  const { campaignId } = change;
  const changeId = await sequenceChange.create(change);
  const isSaved = await (version === 0
    ? campaignSequence.create({ campaignId, changeId })
    : campaignSequence.moveDraft({ campaignId, changeId, version }));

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

    return outlines.map(({ campaignId, senderId, status, stepTypes }) => {
      const channels = channelsOfTypes(stepTypes);

      return {
        campaignId,
        channels,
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
    const current = await findDraft(pick);

    if (current?.template !== template) {
      await saveChange(
        {
          campaignId,
          createdById: userId,
          previousId: current?.changeId ?? null,
          steps: templateSteps(template),
          template,
        },
        version,
      );
    }

    return describeSaved(pick);
  }

  public async change(edit: SequenceEdit): Promise<SequenceDto> {
    const { campaignId, steps, userId, version } = edit;
    const { changeId, template } = await requireDraft(edit);
    await saveChange(
      { campaignId, createdById: userId, previousId: changeId, steps, template },
      version,
    );
    runInBackground(
      repositories.sequenceChange.deleteUnreachable({ campaignId, undoLimit: UNDO_LIMIT }),
      { campaignId, phase: "sequence_history" },
    );

    return describeSaved(edit);
  }

  public async undo(step: SequenceStepBack): Promise<SequenceDto> {
    const { previousId } = await requireDraft(step);
    return this.travel(step, previousId);
  }

  public async redo(step: SequenceStepBack): Promise<SequenceDto> {
    const { nextId } = await requireDraft(step);
    return this.travel(step, nextId);
  }

  public async start(start: SequenceStart): Promise<SequenceDto> {
    const { campaignId, organizationId, timeZone, userId, version } = start;
    const { steps } = await requireDraft(start);

    const { longest } = await sequenceLeadsOf(organizationId, campaignId);

    if (sequenceProblems(steps, longest).length > 0) {
      throw conflict(errors.SEQUENCE_HAS_PROBLEMS);
    }

    const accounts = await repositories.sendingAccount.listConnected({ organizationId, userId });
    const running = accounts.filter(({ status }) => status === SendingAccountStatus.running);

    if (!channelsOf(steps).every((channel) => running.some(({ kind }) => kind === channel))) {
      throw conflict(errors.SEQUENCE_ACCOUNTS_NEEDED);
    }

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

    if (!(await repositories.campaignSequence.setStatus(campaignId, status))) {
      throw conflict(errors.SEQUENCE_CHANGED);
    }

    return this.runAndDescribe(change);
  }

  private async runAndDescribe(owner: SequenceOwner): Promise<SequenceDto> {
    const { campaignId } = owner;
    await reportFailure("sequence_run_now", async () => runSequenceNow(campaignId), {
      campaignId,
    });

    return describeSaved(owner);
  }

  private async travel(step: SequenceStepBack, changeId: string | null): Promise<SequenceDto> {
    const { campaignId, version } = step;

    if (
      changeId !== null &&
      !(await repositories.campaignSequence.moveDraft({ campaignId, changeId, version }))
    ) {
      throw conflict(errors.SEQUENCE_CHANGED);
    }

    return describeSaved(step);
  }
}
