import {
  type Company,
  type LeadWithContext,
  type Person,
  type Signal,
  type SignalGradeWithSignal,
} from "@huglead/db";
import { plainBio } from "./enrichment/bio.js";
import { knownCompanyOf } from "./enrichment/company.js";
import { sourceNames } from "./source-names.js";
import { cleanUntrustedField } from "./untrusted-text.js";
import { parseWebUrl } from "./web-url.js";

export interface TitledLead {
  person: Pick<Person, "company" | "companyId" | "name"> | null;
  personKey: string;
  topSignal: Pick<
    Signal,
    | "authorHandle"
    | "authorHeadline"
    | "authorName"
    | "companyDomain"
    | "companyName"
    | "kind"
    | "parentUrl"
    | "source"
    | "url"
  > | null;
}

function placeOf(signal: TitledLead["topSignal"]): string {
  if (signal === null) {
    return "Unnamed lead";
  }

  const page = signal.source === "web" ? parseWebUrl(signal.url) : null;
  return page === null
    ? `Someone on ${sourceNames[signal.source]}`
    : `Page on ${page.hostname.replace(/^www\./, "")}`;
}

export function leadCompanyOf(
  lead: Omit<TitledLead, "person"> & { person: Pick<Person, "company" | "companyId"> | null },
  company: Pick<Company, "name"> | undefined,
): string | null {
  const { domain, name } = knownCompanyOf(lead);
  return cleanUntrustedField(name ?? company?.name ?? domain);
}

function personNameOf({ person, topSignal }: TitledLead): string | null {
  const names = [person?.name, topSignal?.authorName, topSignal?.authorHandle];
  return names.map(cleanUntrustedField).find((name) => name !== null) ?? null;
}

export function leadTitleOf(lead: TitledLead, company: Pick<Company, "name"> | undefined): string {
  return personNameOf(lead) ?? leadCompanyOf(lead, company) ?? placeOf(lead.topSignal);
}

export function hasPerson(lead: TitledLead): boolean {
  const { person, topSignal } = lead;
  const isPost = topSignal?.source === "reddit" || topSignal?.source === "x";

  return person !== null || personNameOf(lead) !== null || isPost;
}

export function leadPositionOf({ person, topSignal }: LeadWithContext): string | null {
  return plainBio(person?.role ?? person?.headline ?? topSignal?.authorHeadline);
}

export function profileUrlOf({
  person,
  personKey,
}: Pick<LeadWithContext, "person" | "personKey">): string | null {
  const known = person?.linkedinUrl ?? person?.profileUrl;
  return known ?? (parseWebUrl(personKey) === null ? null : personKey);
}

export function topGradeOf(
  { topSignalId }: Pick<LeadWithContext, "topSignalId">,
  grades: readonly SignalGradeWithSignal[],
): SignalGradeWithSignal | undefined {
  return grades.find(({ signalId }) => signalId === topSignalId);
}

export function whyNowOf(
  lead: Pick<LeadWithContext, "topSignalId">,
  grades: readonly SignalGradeWithSignal[],
): string | null {
  const reasons = [topGradeOf(lead, grades), ...grades].map((grade) => grade?.whyNow);
  return reasons.find(Boolean) ?? null;
}
