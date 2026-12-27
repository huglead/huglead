import type { Company, LeadWithContext } from "@huglead/db";
import type { EditLeadContactBody } from "@huglead/shared/validators";
import {
  leadCompanyOf,
  leadPositionOf,
  NOTHING_TYPED,
  shownNameOf,
  shownPersonOf,
  type TypedDetails,
  typedEmployerOf,
} from "../lead-facts.js";
import { draftsAfter } from "../lead-messages.js";
import { canonicalProfileUrl, isCompanyKey, isReadableLinkedIn } from "../person.js";
import { changeContact, type ContactChange } from "./contact-change.js";
import { type ContactPerson, type FoundContact, foundContactOf } from "./contact-clues.js";
import { hasOtherLastName } from "./contact-match.js";
import { isJobAt } from "./current-job.js";

const CLUES = ["editedCompany", "editedLinkedinUrl", "editedName", "editedXUrl"] as const;
const FIELDS = [...CLUES, "editedEmail", "editedPosition"] as const;

/** A company can only be typed where Huglead knows none, because the lead was found by it. */
export function canTypeCompany(lead: LeadWithContext, company: Company | undefined): boolean {
  const isTyped = lead.editedCompany !== null;
  const found = {
    ...lead,
    contactPerson: isTyped ? null : lead.contactPerson,
    editedCompany: null,
  };

  return (
    !isCompanyKey(lead.personKey) && leadCompanyOf(found, isTyped ? undefined : company) === null
  );
}

function typedValue(
  value: string | null | undefined,
  { current, known }: { current: string | null; known: string | null },
): string | null {
  if (value === undefined) {
    return current;
  }

  return value === known ? null : value;
}

function addressOf(url: string | null | undefined): string | null | undefined {
  return url == null ? url : canonicalProfileUrl(url);
}

function typedDetailsOf(lead: LeadWithContext, body: EditLeadContactBody): TypedDetails {
  const untyped = { ...lead, ...NOTHING_TYPED };
  // The contact person was found from what was typed, which must stay for the next search.
  const own = { ...untyped, contactPerson: null };
  const { linkedinUrl, xUrl } = shownPersonOf(own);
  const { email } = shownPersonOf(untyped);
  const { editedCompany, editedEmail, editedLinkedinUrl, editedName, editedPosition, editedXUrl } =
    lead;

  return {
    editedCompany: typedValue(body.company, { current: editedCompany, known: null }),
    editedEmail: typedValue(body.email, { current: editedEmail, known: email }),
    editedLinkedinUrl: typedValue(addressOf(body.linkedinUrl), {
      current: editedLinkedinUrl,
      known: linkedinUrl,
    }),
    editedName: typedValue(body.name, { current: editedName, known: shownNameOf(own) }),
    editedPosition: typedValue(body.position, {
      current: editedPosition,
      known: leadPositionOf(untyped),
    }),
    editedXUrl: typedValue(addressOf(body.xUrl), { current: editedXUrl, known: xUrl }),
  };
}

function hasOtherAddress(known: string | null, typed: string | null): boolean {
  return known !== null && typed !== null && known !== typed;
}

function isAt({ company, employer }: ContactPerson, typed: string) {
  const job = { companyDomain: employer?.domain ?? null, companyName: company };
  return isJobAt(job, typedEmployerOf(typed));
}

function readableProfileOf({ linkedinUrl, profileUrl }: ContactPerson): string | null {
  return [linkedinUrl, profileUrl].find((url) => url !== null && isReadableLinkedIn(url)) ?? null;
}

function hasOtherName({ name }: ContactPerson, typed: string): boolean {
  return name !== null && hasOtherLastName(name, typed);
}

/** Whether the person Huglead found at a company can be the one who was typed. */
function isWhoWasTyped(
  person: ContactPerson,
  { editedLinkedinUrl, editedName, editedXUrl }: TypedDetails,
): boolean {
  const profile = readableProfileOf(person);

  if (profile !== null && editedLinkedinUrl !== null) {
    return profile === editedLinkedinUrl;
  }

  return (
    !hasOtherAddress(person.xUrl, editedXUrl) &&
    (editedName === null || !hasOtherName(person, editedName))
  );
}

/** Whether the person found from the earlier details can still be who the new ones describe. */
function isStillThem(
  { from, person }: FoundContact,
  before: TypedDetails,
  after: TypedDetails,
): boolean {
  if (from === "company") {
    return isWhoWasTyped(person, after);
  }

  const { editedCompany, editedLinkedinUrl, editedName, editedXUrl } = after;

  if (before.editedLinkedinUrl !== null || editedLinkedinUrl !== null) {
    return before.editedLinkedinUrl === null
      ? !hasOtherAddress(readableProfileOf(person), editedLinkedinUrl)
      : before.editedLinkedinUrl === editedLinkedinUrl;
  }

  if (before.editedXUrl !== editedXUrl) {
    return before.editedXUrl === null && !hasOtherAddress(person.xUrl, editedXUrl);
  }

  const isRenamed = editedName !== null && editedName !== before.editedName;
  const hasMoved = editedCompany !== null && editedCompany !== before.editedCompany;

  return (
    (!isRenamed || !hasOtherName(person, editedName)) && (!hasMoved || isAt(person, editedCompany))
  );
}

function changesOf(lead: LeadWithContext, typed: TypedDetails): Partial<TypedDetails> {
  const changes: Partial<TypedDetails> = {};

  for (const field of FIELDS) {
    if (typed[field] !== lead[field]) {
      changes[field] = typed[field];
    }
  }

  return changes;
}

/**
 * What an edit changes on the lead. A value that Huglead found itself is not kept as typed, and a
 * person whom the new details contradict goes, but may come back once those are cleared.
 */
export function contactEditOf(lead: LeadWithContext, body: EditLeadContactBody): ContactChange {
  const typed = typedDetailsOf(lead, body);
  const found = foundContactOf(lead);
  const changes = {
    ...changesOf(lead, typed),
    ...(CLUES.some((clue) => typed[clue] !== lead[clue]) && { contactFailedAt: null }),
  };

  if (found !== null && !isStillThem(found, lead, typed)) {
    return changeContact(lead, null, changes);
  }

  const edited = { ...lead, ...changes };
  return { data: { ...changes, ...draftsAfter(lead, edited) }, lead: edited };
}
