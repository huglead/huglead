import { errors } from "@huglead/shared/constants";
import type { ContactSearchState, LeadContactDto, LeadDetailsDto } from "@huglead/shared/dtos";
import { type EditLeadContactBody, leadContactSchemas } from "@huglead/shared/validators";
import { ApiError, getErrorMessage } from "./api-response";
import { oneLine } from "./one-line";

export type ContactField = keyof typeof leadContactSchemas;

export type EditableLead = Pick<
  LeadDetailsDto,
  "contact" | "hasPerson" | "location" | "name" | "profiles" | "role"
>;
type SearchableLead = Pick<LeadDetailsDto, "company" | "contact" | "contactSearch" | "name">;

interface FieldTexts {
  example?: string;
  label: string;
}

interface ContactChange {
  changes: EditLeadContactBody | null;
  problem: null;
}

interface ContactProblem {
  problem: string;
}

type SlotAction = "edit" | "find";

export interface ContactSlot {
  action: SlotAction | null;
  hint: string;
  icon: "add" | "company" | "person";
  isAnswer: boolean;
  label: string;
  name: string;
  shortLabel: string;
  text: string | null;
}

interface SearchState {
  action: SlotAction | null;
  answer: { label: string; step: string } | null;
  text: string | null;
}

export interface KnownEmail {
  address: string;
  note: string | null;
}

const PROTOCOL = /^https?:\/\/(?:www\.)?/;

export const contactFieldTexts: Record<ContactField, FieldTexts> = {
  company: { example: "Acme or acme.com", label: "Company" },
  email: { example: "name@company.com", label: "Email" },
  linkedinUrl: { example: "linkedin.com/in/name", label: "LinkedIn profile" },
  location: { example: "City, country", label: "Location" },
  name: { label: "Full name" },
  position: { label: "Position" },
  xUrl: { example: "x.com/name", label: "X profile" },
};

const ADD = { label: "Add", step: "Add details." };
const NOT_FOUND = { label: "Not found", step: "Edit details." };

const searchStates: Record<ContactSearchState, SearchState> = {
  available: { action: "find", answer: null, text: null },
  failed: {
    action: "find",
    answer: { label: "Try again", step: "Try again." },
    text: "We couldn't search right now.",
  },
  limit_reached: {
    action: null,
    answer: null,
    text: "You've reached this month's limit for contact searches.",
  },
  needs_details: { action: "edit", answer: ADD, text: "We know too little to search." },
  no_email: { action: "edit", answer: NOT_FOUND, text: "No email found." },
  not_found: { action: "edit", answer: NOT_FOUND, text: "No contact details found." },
  not_offered: { action: "edit", answer: ADD, text: "Reddit doesn't show who this is." },
  searching: { action: null, answer: null, text: "Searching…" },
  wrong_person: {
    action: "edit",
    answer: NOT_FOUND,
    text: "We haven't found the right person yet.",
  },
};

function isSomeoneKnown({ edited, foundFrom }: LeadContactDto): boolean {
  const { location: _location, ...clues } = edited;
  return foundFrom !== null || Object.values(clues).some((typed) => typed !== null);
}

export function canEditDetails({ edited, isCompanyOnly }: LeadContactDto): boolean {
  return !isCompanyOnly || Object.values(edited).some((typed) => typed !== null);
}

function searchTextOf(contact: LeadContactDto, search: ContactSearchState): string | null {
  const { isCompanyOnly, site } = contact;

  if (search === "not_offered" && (isSomeoneKnown(contact) || site !== null)) {
    return null;
  }

  if (site !== null && (search === "no_email" || search === "not_found")) {
    return "No personal email found.";
  }

  return search === "not_found" && isCompanyOnly
    ? "No contact person found."
    : searchStates[search].text;
}

export function contactSlotOf({
  company,
  contact,
  contactSearch,
  name,
}: SearchableLead): ContactSlot | null {
  if (contactSearch === null || contact.email !== null) {
    return null;
  }

  const { isCompanyOnly } = contact;
  const { action, answer } = searchStates[contactSearch];
  const text = searchTextOf(contact, contactSearch);
  const label = answer?.label ?? (isCompanyOnly ? "Find person" : "Find email");
  const wholeAction = isCompanyOnly ? `${label} at ${company ?? name}` : `${label} for ${name}`;
  const hint = answer === null ? (text ?? wholeAction) : [text, answer.step].join(" ").trim();

  return {
    action,
    hint,
    icon: answer === ADD ? "add" : isCompanyOnly ? "company" : "person",
    isAnswer: answer !== null,
    label,
    name: hint.includes(label) ? hint : `${label}. ${hint}`,
    shortLabel: answer?.label ?? "Find",
    text,
  };
}

export function emailNoteOf({
  company,
  contact: { emailAt },
}: Pick<LeadDetailsDto, "company" | "contact">): string | null {
  switch (emailAt?.kind) {
    case undefined:
    case "company":
      return null;
    case "mailbox":
      return "Personal address";
    case "unconfirmed":
      return `At ${emailAt.name}`;
    case "other_company":
      return company === null ? `At ${emailAt.name}` : `At ${emailAt.name}, not ${company}`;
  }
}

export function knownEmailsOf(lead: Pick<LeadDetailsDto, "company" | "contact">): KnownEmail[] {
  const { email, site } = lead.contact;
  const own = email === null ? [] : [{ address: email, note: emailNoteOf(lead) }];

  return site === null
    ? own
    : [
        ...own,
        {
          address: site.email,
          note: `From the site they shared, ${new URL(site.url).hostname}`,
        },
      ];
}

export function writtenAddress(url: string | null): string {
  const address = (url ?? "").replace(PROTOCOL, "");

  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

function knownTextOf(lead: EditableLead, field: ContactField): string | null {
  const { contact, hasPerson, location, name, profiles, role } = lead;

  switch (field) {
    case "company":
      return contact.edited.company;
    case "email":
      return contact.email;
    case "linkedinUrl":
      return writtenAddress(profiles.linkedin?.url ?? null);
    case "location":
      return location;
    case "name":
      return hasPerson ? name : null;
    case "position":
      return role;
    case "xUrl":
      return writtenAddress(profiles.x?.url ?? null);
  }
}

export function contactTextOf(lead: EditableLead, field: ContactField): string {
  return oneLine(knownTextOf(lead, field) ?? "");
}

export function contactChangeOf(
  lead: EditableLead,
  field: ContactField,
  text: string,
): ContactChange | ContactProblem {
  const typed = text.trim();

  if (typed === contactTextOf(lead, field)) {
    return { changes: null, problem: null };
  }

  if (typed === "" && lead.contact.edited[field] !== null) {
    return { changes: { [field]: null }, problem: null };
  }

  const { data, error } = leadContactSchemas[field].safeParse(typed);

  return error === undefined
    ? { changes: { [field]: data }, problem: null }
    : { problem: error.issues.map(({ message }) => message).join(" ") };
}

function hasCode(err: unknown, code: string): boolean {
  return err instanceof ApiError && err.message === code;
}

export function isProfileUnavailable(err: unknown): boolean {
  return hasCode(err, errors.PROFILE_UNAVAILABLE);
}

export function contactErrorOf(err: unknown): string {
  if (isProfileUnavailable(err)) {
    return "This profile can't be added.";
  }

  return hasCode(err, errors.CONFLICT)
    ? "This lead just changed. Please try again."
    : getErrorMessage(err, "Couldn't save this. Please try again.");
}
