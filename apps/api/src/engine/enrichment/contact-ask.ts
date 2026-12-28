import { type LeadWithContext, type Person, repositories } from "@huglead/db";
import { randomUUID } from "node:crypto";
import { isMissingKey } from "../missing-key.js";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import type { ContactTarget } from "./contact-clues.js";
import { endContactRequest } from "./contact-request.js";
import { paidSearchOf, withoutSearch, withSearch } from "./contact-state.js";

export interface Mark {
  end?: () => Promise<void>;
  set: () => Promise<boolean>;
  undo?: () => Promise<unknown>;
}

export function isUnanswered(err: unknown): boolean {
  return isMissingKey(err) || (err instanceof VendorError && (err.isCostUnknown || err.isFree));
}

export async function askOnce<T>(
  lead: LeadWithContext,
  target: ContactTarget,
  mark: Mark,
  ask: (recordUsage: RecordUsage) => Promise<T>,
): Promise<T | null> {
  const id = `lead-contact:${randomUUID()}`;
  const { cap, provider } = paidSearchOf(target);
  const isReserved = await reserveMonthly({
    ...cap,
    id,
    leadId: lead.id,
    productId: lead.productId,
    provider,
  });

  if (!isReserved) {
    return null;
  }

  return settledRead(id, "lead_contact_cost", async (recordUsage) => {
    if (!(await mark.set())) {
      return null;
    }

    let answer: T;

    try {
      answer = await ask(recordUsage);
    } catch (err) {
      if (isUnanswered(err)) {
        await endContactRequest(lead, "failed");
        await mark.undo?.();
      } else {
        await mark.end?.();
      }

      throw err;
    }

    await mark.end?.();
    return answer;
  });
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

export function markOnLead(
  { contactRequestedAt, contactSearchedAt, contactSearches, id }: LeadWithContext,
  hash: string,
): Mark {
  const now = new Date();

  return {
    set: async () =>
      repositories.lead.updateIfContactUnchanged(
        { contactRequestedAt, contactSearchedAt, id },
        { contactSearchedAt: now, contactSearches: withSearch(contactSearches, hash, null) },
      ),
    undo: async () => {
      const remembered = (await repositories.lead.findById(id))?.contactSearches ?? {};

      return repositories.lead.updateIfContactUnchanged(
        { contactSearchedAt: now, id },
        { contactSearchedAt, contactSearches: withoutSearch(remembered, hash) },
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
