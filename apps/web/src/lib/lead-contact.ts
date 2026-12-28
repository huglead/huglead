import { errors } from "@huglead/shared/constants";
import type { ContactSearchState, LeadContactDto, LeadDetailsDto } from "@huglead/shared/dtos";
import { type EditLeadContactBody, leadContactSchemas } from "@huglead/shared/validators";
import { ApiError, getErrorMessage } from "./api-response";

export type ContactField = keyof typeof leadContactSchemas;

type EditableLead = Pick<LeadDetailsDto, "contact" | "hasPerson" | "name" | "profiles" | "role">;
type SearchableLead = Pick<LeadDetailsDto, "contact" | "contactSearch">;

interface FieldTexts {
  edit: string;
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

type ContactAction = "add_details" | "find" | "retry" | "searching";

export interface ContactLine {
  action: ContactAction | null;
  canAddEmail: boolean;
  text: string | null;
}

const PROTOCOL = /^https?:\/\/(?:www\.)?/;

export const contactFieldTexts: Record<ContactField, FieldTexts> = {
  company: { edit: "Edit company", example: "Acme or acme.com", label: "Company" },
  email: { edit: "Edit email", example: "name@company.com", label: "Email" },
  linkedinUrl: {
    edit: "Edit LinkedIn profile",
    example: "linkedin.com/in/name",
    label: "LinkedIn profile",
  },
  name: { edit: "Edit name", label: "Name" },
  position: { edit: "Edit position", label: "Position" },
  xUrl: { edit: "Edit X profile", example: "x.com/name", label: "X profile" },
};

const searchLines: Record<ContactSearchState, Omit<ContactLine, "canAddEmail">> = {
  available: { action: "find", text: null },
  failed: { action: "retry", text: "We couldn't search right now." },
  limit_reached: {
    action: null,
    text: "You've reached this month's limit for contact searches.",
  },
  needs_details: { action: "add_details", text: "We know too little to search." },
  no_email: { action: null, text: "No email found." },
  not_found: { action: "add_details", text: "No contact details found." },
  not_offered: { action: "add_details", text: "Reddit doesn't show who this is." },
  searching: { action: "searching", text: null },
  wrong_person: { action: "add_details", text: "We haven't found the right person yet." },
};

const foundNotes: Record<NonNullable<LeadContactDto["foundFrom"]>, string> = {
  added_details: "Found from what you added.",
  company: "Found at this company.",
  name_and_company: "Found by name and company.",
  own_site: "Found through their own site.",
};

export function findContactLabel({ isCompanyOnly }: Pick<LeadContactDto, "isCompanyOnly">): string {
  return isCompanyOnly ? "Find a person to contact" : "Find contact details";
}

function isSomeoneKnown({ edited, foundFrom }: LeadContactDto): boolean {
  return foundFrom !== null || Object.values(edited).some((typed) => typed !== null);
}

export function contactLineOf({ contact, contactSearch }: SearchableLead): ContactLine | null {
  if (contactSearch === null || contact.email !== null) {
    return null;
  }

  const line = { ...searchLines[contactSearch], canAddEmail: !contact.isCompanyOnly };

  if (contactSearch === "not_offered" && (isSomeoneKnown(contact) || contact.site !== null)) {
    return { ...line, text: null };
  }

  if (contact.site !== null && (contactSearch === "no_email" || contactSearch === "not_found")) {
    return { ...line, text: "No personal email found." };
  }

  return contactSearch === "not_found" && contact.isCompanyOnly
    ? { ...line, text: "No contact person found." }
    : line;
}

export function emailNoteOf({
  company,
  contact: { emailAt },
}: Pick<LeadDetailsDto, "company" | "contact">): string | null {
  switch (emailAt?.kind) {
    case undefined:
      return null;
    case "mailbox":
      return "Personal address";
    case "company":
    case "unconfirmed":
      return `At ${emailAt.name}`;
    case "other_company":
      return company === null ? `At ${emailAt.name}` : `At ${emailAt.name}, not ${company}`;
  }
}

export function siteNoteOf({ url }: NonNullable<LeadContactDto["site"]>): string {
  return `From the site they shared, ${new URL(url).hostname}`;
}

export function foundNoteOf({
  foundFrom,
  foundThrough,
}: Pick<LeadContactDto, "foundFrom" | "foundThrough">): string | null {
  if (foundThrough !== null) {
    return `Found through their ${foundThrough.includes(".") ? "site" : "product"}, ${foundThrough}.`;
  }

  return foundFrom === null ? null : foundNotes[foundFrom];
}

export function writtenAddress(url: string | null): string {
  const address = (url ?? "").replace(PROTOCOL, "");

  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

export function contactTextOf(lead: EditableLead, field: ContactField): string {
  const { contact, hasPerson, name, profiles, role } = lead;

  switch (field) {
    case "company":
      return contact.edited.company ?? "";
    case "email":
      return contact.email ?? "";
    case "linkedinUrl":
      return writtenAddress(profiles.linkedin?.url ?? null);
    case "name":
      return hasPerson ? name : "";
    case "position":
      return role ?? "";
    case "xUrl":
      return writtenAddress(profiles.x?.url ?? null);
  }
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

export function isTooLittleToSearch(err: unknown): boolean {
  return hasCode(err, errors.CONTACT_DETAILS_NEEDED);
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
