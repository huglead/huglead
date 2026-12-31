import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { personProfileAt } from "@huglead/shared/utils";
import type { EditLeadContactBody } from "@huglead/shared/validators";
import {
  contactChangeOf,
  contactErrorOf,
  type ContactField,
  contactTextOf,
  type EditableLead,
  isProfileUnavailable,
  writtenAddress,
} from "./lead-contact";

export type ContactFormOpener = "add_details" | "add_email" | "edit";

export type ContactTexts = Partial<Record<ContactField, string>>;

interface ContactEdits {
  changes: EditLeadContactBody;
  problems: ContactTexts;
}

const FIELDS = [
  "name",
  "position",
  "company",
  "location",
  "email",
  "linkedinUrl",
  "xUrl",
] as const satisfies readonly ContactField[];
const PROFILE_FIELDS = ["linkedinUrl", "xUrl"] as const satisfies readonly ContactField[];

export function contactFieldsOf({
  contact: { canTypeCompany },
}: Pick<LeadDetailsDto, "contact">): ContactField[] {
  return FIELDS.filter((field) => field !== "company" || canTypeCompany);
}

export function firstContactFieldOf(lead: EditableLead, opener: ContactFormOpener): ContactField {
  if (opener === "add_email") {
    return "email";
  }

  return opener === "add_details" && contactTextOf(lead, "linkedinUrl") === ""
    ? "linkedinUrl"
    : "name";
}

export function suggestedTextsOf(lead: EditableLead, opener: ContactFormOpener): ContactTexts {
  const profile = personProfileAt(lead.contact.suggestedProfileUrl ?? "");

  if (profile === null || opener !== "add_details") {
    return {};
  }

  const field = `${profile.network}Url` as const;
  return contactTextOf(lead, field) === "" ? { [field]: writtenAddress(profile.url) } : {};
}

export function contactEditsOf(lead: EditableLead, texts: ContactTexts): ContactEdits {
  const edits: ContactEdits = { changes: {}, problems: {} };

  for (const field of contactFieldsOf(lead)) {
    const change = contactChangeOf(lead, field, texts[field] ?? contactTextOf(lead, field));

    if (change.problem === null) {
      Object.assign(edits.changes, change.changes);
    } else {
      edits.problems[field] = change.problem;
    }
  }

  return edits;
}

export function refusedProfilesOf(err: unknown, changes: EditLeadContactBody): ContactTexts {
  const refused = isProfileUnavailable(err)
    ? PROFILE_FIELDS.filter((field) => changes[field] != null)
    : [];

  return Object.fromEntries(refused.map((field) => [field, contactErrorOf(err)]));
}
