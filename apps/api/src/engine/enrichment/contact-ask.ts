import { type LeadWithContext, type Person, repositories, type UsageProvider } from "@huglead/db";
import { reportError } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { isMissingKey } from "../missing-key.js";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { endContactRequest, type RequestedLead } from "./contact-request.js";
import { type EarlierSearch, withoutSearch, withSearch } from "./contact-state.js";

export interface Mark {
  set: () => Promise<boolean>;
  undo?: () => Promise<unknown>;
}

export interface Asked<T> {
  answer: T;
}

type PaidStep = keyof typeof steps;

interface StepLimits {
  maxCostMicros: number;
}

interface Reservation {
  id: string;
  isRepeat: boolean;
}

const { contact, steps } = engineConstants.contactSearch;

const providers: Record<PaidStep, UsageProvider> = {
  account: "socialdata",
  email: "treg",
  people: "treg",
  web: "context_dev",
};

function isUnanswered(err: unknown): boolean {
  return isMissingKey(err) || (err instanceof VendorError && (err.isCostUnknown || err.isFree));
}

export async function readableAnswer<T>(
  ask: () => Promise<T>,
  extra: { leadId: string; phase: string },
): Promise<T | null> {
  try {
    return await ask();
  } catch (err) {
    if (isUnanswered(err)) {
      throw err;
    }

    reportError(err, { extra });
    return null;
  }
}

function reservationId(
  { contactRequestedAt, id }: Pick<RequestedLead, "contactRequestedAt" | "id">,
  step: string,
): string {
  return `lead-contact:${id}:${String(contactRequestedAt.getTime())}:${step}`;
}

async function reserveStep(lead: RequestedLead, step: PaidStep): Promise<Reservation | null> {
  const id = reservationId(lead, step);
  const { maxCostMicros }: StepLimits = steps[step];
  const usages = await Promise.all(
    Object.entries<StepLimits>(steps).map(async ([name, limits]) => ({
      micros: limits.maxCostMicros,
      name,
      usage: await repositories.providerUsage.findById(reservationId(lead, name)),
    })),
  );
  const reserved = usages.filter(({ usage }) => usage !== null);
  const clickMicros = reserved
    .filter(({ name }) => name !== step)
    .reduce((sum, { micros }) => sum + micros, maxCostMicros);
  const isReserved =
    clickMicros <= contact.maxCostMicros &&
    (await reserveMonthly({
      ...contact,
      id,
      leadId: lead.id,
      maxCostMicros,
      productId: lead.productId,
      provider: providers[step],
    }));

  return isReserved ? { id, isRepeat: reserved.some(({ name }) => name === step) } : null;
}

export async function askOnce<T>(
  lead: RequestedLead,
  step: PaidStep,
  mark: Mark,
  ask: (recordUsage: RecordUsage) => Promise<T>,
): Promise<Asked<T> | null> {
  const reservation = await reserveStep(lead, step);

  if (reservation === null) {
    return null;
  }

  const askMarked = async (recordUsage: RecordUsage): Promise<Asked<T> | null> => {
    if (!(await mark.set())) {
      return null;
    }

    try {
      return { answer: await ask(recordUsage) };
    } catch (err) {
      await endContactRequest(lead, "failed");
      await mark.undo?.();
      throw err;
    }
  };

  // What the lost first try of the same click cost is unknown, so its reservation stays counted.
  return reservation.isRepeat
    ? askMarked(async () => undefined)
    : settledRead(reservation.id, "lead_contact_cost", askMarked);
}

export function requestMark({ contactRequestedAt, contactSearchedAt, id }: LeadWithContext): Mark {
  return {
    set: async () =>
      repositories.lead.updateIfContactUnchanged(
        { contactRequestedAt, contactSearchedAt, id },
        { contactFailedAt: null },
      ),
  };
}

export function markStep(
  { contactRequestedAt, contactSearchedAt, contactSearches, id }: LeadWithContext,
  hash: string,
  unfinishedAt: EarlierSearch["unfinishedAt"],
): Mark {
  const { [hash]: before } = contactSearches;
  const now = new Date();

  return {
    set: async () =>
      repositories.lead.updateIfContactUnchanged(
        { contactRequestedAt, contactSearchedAt, id },
        {
          contactSearchedAt: now,
          contactSearches: withSearch(contactSearches, hash, null, { unfinishedAt }),
        },
      ),
    undo: async () => {
      const remembered = (await repositories.lead.findById(id))?.contactSearches ?? {};
      const others = withoutSearch(remembered, hash);

      return repositories.lead.updateIfContactUnchanged(
        { contactSearchedAt: now, id },
        { contactSearches: before === undefined ? others : { ...others, [hash]: before } },
      );
    },
  };
}

export function markOnPerson(person: Person, hash: string): Mark {
  const { contactCheckedAt, contactClues, contactMatched, id } = person;
  const check = { contactCheckedAt: new Date(), contactClues: hash, contactMatched: null };

  return {
    set: async () => repositories.person.replaceContactCheck(id, person, check),
    undo: async () =>
      repositories.person.replaceContactCheck(id, check, {
        contactCheckedAt,
        contactClues,
        contactMatched,
      }),
  };
}
