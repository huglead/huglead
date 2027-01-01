import {
  type AccountAtUnipile,
  type CampaignProduct,
  type ClaimedText,
  type LeadConnection,
  LeadMessageFailure,
  type LeadStep,
  type LeadStepChanges,
  LeadStepSkip,
  LeadStepState,
  type LeadWithContext,
  MessageChannel,
  repositories,
  type RunningSequence,
  SendingAccountKind,
} from "@huglead/db";
import type { SequenceEntry } from "@huglead/shared/sequence";
import { type ClaimedPlaces, claimPlaces, type PlaceLimit } from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { leadChannels } from "../drafting/channels.js";
import { profileAddressOf, readConnection, type ReadPerson } from "../sending/connections.js";
import { profileLimitOf } from "../sending/daily-limit.js";
import { learnFromRefusal } from "../sending/press.js";
import { failureOf } from "../sending/refusal.js";
import { isLimitReached } from "../vendors/unipile-linkedin-people.js";

export interface StepTask {
  account: AccountAtUnipile;
  entry: SequenceEntry;
  lead: LeadWithContext;
  /** The LinkedIn profile of whoever this step reaches, or `null` when it doesn't say so. */
  personAddress: string | null;
  product: CampaignProduct;
  sequence: RunningSequence;
  step: LeadStep;
}

export interface AddressedTask extends StepTask {
  address: string;
}

export type Outcome = LeadMessageFailure | LeadStepChanges;

export interface ReadyStep {
  /** Resolves to `null` when nobody can say whether it happened. */
  act: (claimedAt: Date) => Promise<Outcome | null>;
  places: ClaimedPlaces;
  postId: string | null;
  text: ClaimedText | null;
}

/** `null` says that the step has to be looked at again from the start. */
export type Prepared = LeadStepChanges | ReadyStep | null;

export const NO_PLACES: ClaimedPlaces = { keys: [], value: "" };

export const NOT_REACHED: Readonly<Record<SendingAccountKind, LeadStepSkip>> = {
  email: LeadStepSkip.no_address,
  linkedin: LeadStepSkip.no_profile,
};

export class NoPlaceError extends Error {
  public override readonly name = "NoPlaceError";

  public readonly limit: PlaceLimit;

  public constructor(limit: PlaceLimit) {
    super("No place is left in a daily limit");
    this.limit = limit;
  }
}

/** Learns from what Unipile refused. Resolves to `null` when nobody can say whether it happened. */
export async function failureFrom(
  { account, step }: { account: AccountAtUnipile; step: Pick<LeadStep, "id"> },
  err: unknown,
  startedAt: Date,
): Promise<LeadMessageFailure | null> {
  const failure = isLimitReached(err) ? LeadMessageFailure.limit_reached : failureOf(err);

  if (failure === null) {
    reportError(err, { extra: { leadStepId: step.id, phase: "sequence_step" } });
  } else {
    await learnFromRefusal(failure, { account, err, startedAt });
  }

  return failure;
}

export async function takePlace(step: LeadStep, limit: PlaceLimit): Promise<ClaimedPlaces> {
  const places = await claimPlaces([limit], { id: step.id });

  if (places === null) {
    throw new NoPlaceError(limit);
  }

  return places;
}

export function addressOf(lead: LeadWithContext, kind: SendingAccountKind): string | null {
  if (kind === SendingAccountKind.linkedin) {
    return profileAddressOf(lead);
  }

  return leadChannels(lead).find(({ channel }) => channel === MessageChannel.email)?.sendTo ?? null;
}

export function waitingUntil(at: Date): LeadStepChanges {
  return { dueAt: at, handedOutAt: null, waitsUntil: at };
}

/** Puts a claimed step back for the next plan, as nothing was sent. */
export function backInLine(): LeadStepChanges {
  return { claimedAt: null, handedOutAt: null, postId: null, state: LeadStepState.waiting };
}

export function skippedFor(reason: LeadStepSkip): LeadStepChanges {
  return { doneAt: new Date(), skippedFor: reason, state: LeadStepState.skipped };
}

export async function connectionOf({
  account,
  address,
  lead,
}: AddressedTask): Promise<LeadConnection | null> {
  const known = await repositories.leadConnection.find({
    leadId: lead.id,
    sendingAccountId: account.id,
  });

  return known?.address === address ? known : null;
}

export async function readPerson({
  account,
  address,
  lead,
  step,
}: AddressedTask): Promise<ReadPerson> {
  await takePlace(step, profileLimitOf(account));

  return readConnection(account, {
    address,
    leadId: lead.id,
    organizationId: lead.organizationId,
  });
}

export async function personIdOf(task: AddressedTask): Promise<string | null> {
  return (await connectionOf(task))?.personId ?? (await readPerson(task)).personId;
}
