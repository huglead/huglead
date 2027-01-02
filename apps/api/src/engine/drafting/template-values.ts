import type { Company, Signal, UnsentLead } from "@huglead/db";
import type { TemplateVariable } from "@huglead/shared/constants";
import { containsLink } from "@huglead/shared/utils";
import { textTerms } from "../fingerprint.js";
import { type ContactLead, isSomeoneElse, shownCompanyOf, shownRoleOf } from "../lead-facts.js";
import { type PersonName, personNameOf } from "../person-name.js";
import { isLinkedInPerson } from "../person.js";
import { cleanUntrustedField } from "../untrusted-text.js";

type KnownSignal = NonNullable<UnsentLead["topSignal"]>;

export interface TemplateLead extends ContactLead {
  topSignal: Pick<Signal, keyof KnownSignal> | null;
}

export type TemplateValues = Record<TemplateVariable, string | null>;

const VALUE_MAX_LENGTH = 60;
const NOT_PLAIN = /[{}[\]<>@|•\p{Extended_Pictographic}]/u;
const HAS_LETTER = /\p{L}/u;
const NO_COMPANY = new Set([
  "business owner",
  "confidential",
  "confidential company",
  "freelance",
  "freelancer",
  "independent",
  "independent consultant",
  "n a",
  "na",
  "none",
  "not applicable",
  "not specified",
  "personal",
  "private",
  "private company",
  "retired",
  "self",
  "self employed",
  "selfemployed",
  "startup",
  "stealth",
  "stealth mode",
  "stealth mode startup",
  "stealth startup",
  "student",
  "undisclosed",
  "unemployed",
  "unknown",
  "various",
]);

export function knownCounts(leads: readonly TemplateValues[]): Record<TemplateVariable, number> {
  const count = (variable: TemplateVariable): number =>
    leads.filter((values) => values[variable] !== null).length;

  return {
    first_name: count("first_name"),
    last_name: count("last_name"),
    company: count("company"),
    job_title: count("job_title"),
    sender_name: count("sender_name"),
  };
}

export function plainValue(value: string | null | undefined): string | null {
  const text = cleanUntrustedField(value)?.replace(/\s+/g, " ") ?? "";
  const isPlain =
    HAS_LETTER.test(text) &&
    text.length <= VALUE_MAX_LENGTH &&
    !NOT_PLAIN.test(text) &&
    !containsLink(text);

  return isPlain ? text : null;
}

function addressedNameOf(lead: TemplateLead): PersonName {
  const { contactPerson, editedName, person, personKey, topSignal } = lead;
  const isOwnNameReal = isLinkedInPerson(person?.profileUrl ?? personKey) && !isSomeoneElse(lead);
  const ownName = isOwnNameReal ? (person?.name ?? topSignal?.authorName) : null;

  return personNameOf(editedName ?? contactPerson?.name ?? ownName);
}

function companyIn(lead: TemplateLead, company: Pick<Company, "name"> | undefined): string | null {
  const name = plainValue(shownCompanyOf(lead).name ?? company?.name);
  return name === null || NO_COMPANY.has(textTerms(name).join(" ")) ? null : name;
}

export function templateValuesOf(
  lead: TemplateLead,
  company: Pick<Company, "name"> | undefined,
  senderName: string | null | undefined,
): TemplateValues {
  const { first, last } = addressedNameOf(lead);

  return {
    first_name: plainValue(first),
    last_name: plainValue(last),
    company: companyIn(lead, company),
    job_title: plainValue(shownRoleOf(lead, company)),
    sender_name: plainValue(senderName),
  };
}
