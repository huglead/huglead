import {
  type Company,
  foundLeadStatuses,
  type Lead,
  type LeadGrade,
  LeadStatus,
  type LeadWithContext,
  type Person,
  type Signal,
  type UnsentLead,
} from "@huglead/db";
import { companyAddress } from "@huglead/shared/utils";
import { plainBio } from "./enrichment/bio.js";
import { companiesOf, jobHeadlineOf, knownCompanyOf } from "./enrichment/company.js";
import { type Employer, isJobAt } from "./enrichment/current-job.js";
import { statedEmployer, statedJobTitle } from "./grading/headline-jobs.js";
import {
  canonicalProfileUrl,
  isLinkedInPerson,
  isReadableLinkedIn,
  isRedditPerson,
  isXPerson,
} from "./person.js";
import { sourceNames } from "./source-names.js";
import { isSameCompanyName } from "./targeting/company-name.js";
import { cleanUntrustedField } from "./untrusted-text.js";
import { parseWebUrl } from "./web-url.js";

type PersonFacts = Pick<Person, keyof NonNullable<UnsentLead["person"]>>;
type ContactFacts = PersonFacts & { employer: Pick<Company, "domain"> | null };
export type TypedDetails = Pick<
  Lead,
  | "editedCompany"
  | "editedEmail"
  | "editedLinkedinUrl"
  | "editedLocation"
  | "editedName"
  | "editedPosition"
  | "editedXUrl"
>;

export const NOTHING_TYPED: TypedDetails = {
  editedCompany: null,
  editedEmail: null,
  editedLinkedinUrl: null,
  editedLocation: null,
  editedName: null,
  editedPosition: null,
  editedXUrl: null,
};

export interface ContactLead extends TypedDetails {
  contactPerson: ContactFacts | null;
  namedCompanyId: string | null;
  person: PersonFacts | null;
  personKey: string;
}

export type ShownPerson = Omit<PersonFacts, "profileUrl">;

export interface TitledLead extends ContactLead {
  topSignal: Pick<
    Signal,
    | "authorHandle"
    | "authorHeadline"
    | "authorName"
    | "companyDomain"
    | "companyName"
    | "kind"
    | "parentUrl"
    | "postedAt"
    | "source"
    | "url"
  > | null;
}

export function isWorkedOn({ status }: Pick<Lead, "status">): boolean {
  return status !== LeadStatus.new && foundLeadStatuses.includes(status);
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

export function typedEmployerOf(company: string): Employer {
  const address = companyAddress(company);
  return address?.type === "website"
    ? { domain: address.domain, name: null }
    : { domain: null, name: company };
}

function canonical(urls: ReadonlyArray<string | null | undefined>): string[] {
  return urls.flatMap((url) => canonicalProfileUrl(url ?? "") ?? []);
}

export function hasOtherLinkedIn({
  contactPerson,
  editedLinkedinUrl,
  person,
  personKey,
}: ContactLead): boolean {
  const own = canonical([person?.linkedinUrl, person?.profileUrl, personKey]);
  const current = canonical([
    editedLinkedinUrl,
    contactPerson?.linkedinUrl,
    contactPerson?.profileUrl,
  ]);

  return (
    own.some(isReadableLinkedIn) &&
    (editedLinkedinUrl !== null || current.some(isReadableLinkedIn)) &&
    !current.some((url) => own.includes(url))
  );
}

export function isSomeoneElse(lead: ContactLead): boolean {
  return lead.contactPerson !== null && hasOtherLinkedIn(lead);
}

export function authorOf<T>(lead: ContactLead & { topSignal: T | null }): T | null {
  return isSomeoneElse(lead) ? null : lead.topSignal;
}

function ownPersonOf(lead: ContactLead): PersonFacts | null {
  return isSomeoneElse(lead) ? null : lead.person;
}

export function unlessCompany(
  text: string | null | undefined,
  company: string | null | undefined,
): string | null {
  return text == null || isSameCompanyName(text, company ?? "") ? null : text;
}

function shownJobOf(
  lead: ContactLead,
): Pick<PersonFacts, "company" | "companyId" | "enrichedAt" | "foundCompanyId" | "role"> {
  const { contactPerson, editedCompany, editedPosition } = lead;
  const isContactJobKnown = (contactPerson?.company ?? contactPerson?.role ?? null) !== null;
  const found = isContactJobKnown ? contactPerson : ownPersonOf(lead);
  const job = {
    company: found?.company ?? null,
    companyId: found?.companyId ?? null,
    enrichedAt: found?.enrichedAt ?? null,
    foundCompanyId: found?.foundCompanyId ?? null,
    role: editedPosition ?? unlessCompany(found?.role, found?.company ?? editedCompany),
  };

  if (editedCompany === null) {
    return job;
  }

  const jobAt = {
    companyDomain: isContactJobKnown ? (contactPerson?.employer?.domain ?? null) : null,
    companyName: job.company,
  };

  if (isJobAt(jobAt, typedEmployerOf(editedCompany))) {
    return job;
  }

  return {
    ...job,
    company: editedCompany,
    companyId: null,
    foundCompanyId: null,
    role: job.company === null ? job.role : editedPosition,
  };
}

function knownAddressesOf(lead: ContactLead) {
  const { contactPerson, person, personKey } = lead;
  const own = ownPersonOf(lead);
  const contact = [contactPerson?.linkedinUrl, contactPerson?.xUrl, contactPerson?.profileUrl];
  const found = [person?.profileUrl, personKey, own?.linkedinUrl, own?.xUrl];

  return { contact: canonical(contact), found: canonical(found) };
}

export function shownPersonOf(lead: ContactLead): ShownPerson {
  const { contactPerson, editedEmail, editedLinkedinUrl, editedLocation, editedName, editedXUrl } =
    lead;
  const person = ownPersonOf(lead);
  const { contact, found } = knownAddressesOf(lead);
  const linkedinUrls = [...contact, ...found];

  return {
    ...shownJobOf(lead),
    avatarUrl: contactPerson?.avatarUrl ?? person?.avatarUrl ?? null,
    email: editedEmail ?? contactPerson?.email ?? person?.email ?? null,
    headline: contactPerson?.headline ?? person?.headline ?? null,
    linkedinUrl:
      editedLinkedinUrl ??
      linkedinUrls.find(isReadableLinkedIn) ??
      linkedinUrls.find(isLinkedInPerson) ??
      null,
    location: editedLocation ?? contactPerson?.location ?? person?.location ?? null,
    name: editedName ?? contactPerson?.name ?? person?.name ?? null,
    xUrl: editedXUrl ?? [...found, ...contact].find(isXPerson) ?? null,
  };
}

export function everyProfileOf(lead: ContactLead): string[] {
  const { editedLinkedinUrl, editedXUrl } = lead;
  const { contact, found } = knownAddressesOf(lead);
  const urls = isSomeoneElse(lead) ? contact : [...contact, ...found];

  return [
    ...(editedLinkedinUrl === null ? urls.filter(isLinkedInPerson) : [editedLinkedinUrl]),
    ...(editedXUrl === null ? urls.filter(isXPerson) : [editedXUrl]),
    ...urls.filter(isRedditPerson),
  ];
}

type EmployedLead = ContactLead & Omit<Parameters<typeof knownCompanyOf>[0], "person">;

function shownFieldsOf<T extends EmployedLead>(lead: T) {
  const person = shownPersonOf(lead);
  const isOwnEmployer = person.company === (ownPersonOf(lead)?.company ?? null);

  return {
    ...lead,
    namedCompanyId: isOwnEmployer ? lead.namedCompanyId : null,
    person,
    topSignal: authorOf(lead),
  };
}

export function shownCompanyOf(lead: EmployedLead): ReturnType<typeof knownCompanyOf> {
  return knownCompanyOf(shownFieldsOf(lead));
}

export function shownRoleOf(
  lead: EmployedLead,
  company: Pick<Company, "name"> | undefined,
): string | null {
  const shown = shownFieldsOf(lead);
  const headline = jobHeadlineOf(shown);
  const isAtCompany = isSameCompanyName(
    statedEmployer(headline) ?? "",
    shownCompanyOf(lead).name ?? "",
  );

  return (
    lead.editedPosition ??
    unlessCompany(shown.person.role, leadCompanyOf(lead, company)) ??
    (isAtCompany ? statedJobTitle(headline) : null)
  );
}

export async function shownCompaniesOf(
  leads: ReadonlyArray<EmployedLead & Pick<Lead, "id">>,
): Promise<Map<string, Company>> {
  return companiesOf(leads.map(shownFieldsOf));
}

export function leadCompanyOf(
  lead: EmployedLead,
  company: Pick<Company, "name"> | undefined,
): string | null {
  const { domain, name } = shownCompanyOf(lead);
  return cleanUntrustedField(name ?? company?.name ?? domain);
}

export function shownNameOf(lead: TitledLead): string | null {
  const author = authorOf(lead);
  const names = [shownPersonOf(lead).name, author?.authorName, author?.authorHandle];

  return names.map(cleanUntrustedField).find((name) => name !== null) ?? null;
}

export function leadTitleOf(lead: TitledLead, company: Pick<Company, "name"> | undefined): string {
  return shownNameOf(lead) ?? leadCompanyOf(lead, company) ?? placeOf(lead.topSignal);
}

export function hasPerson(lead: TitledLead): boolean {
  const { contactPerson, person, topSignal } = lead;
  const isPost = topSignal?.source === "reddit" || topSignal?.source === "x";
  const { linkedinUrl, xUrl } = shownPersonOf(lead);

  return (
    [contactPerson, linkedinUrl, person, shownNameOf(lead), xUrl].some((known) => known !== null) ||
    isPost
  );
}

export function leadPositionOf(
  lead: TitledLead,
  company: Pick<Company, "name"> | undefined,
): string | null {
  const headline = shownPersonOf(lead).headline ?? authorOf(lead)?.authorHeadline;
  return plainBio(
    shownRoleOf(lead, company) ?? unlessCompany(headline, leadCompanyOf(lead, company)),
  );
}

export function profileUrlOf(lead: ContactLead): string | null {
  const { person, personKey } = lead;
  const { linkedinUrl, xUrl } = shownPersonOf(lead);
  const known = linkedinUrl ?? person?.profileUrl ?? xUrl;

  return known ?? (parseWebUrl(personKey) === null ? null : personKey);
}

export function topGradeOf(
  { campaignId, topSignalId }: Pick<LeadWithContext, "campaignId" | "topSignalId">,
  grades: readonly LeadGrade[],
): LeadGrade | undefined {
  return grades.find((grade) => grade.campaignId === campaignId && grade.signalId === topSignalId);
}

export function whyNowOf(
  lead: Pick<LeadWithContext, "campaignId" | "topSignalId">,
  grades: readonly LeadGrade[],
): string | null {
  const ofCampaign = grades.filter(({ campaignId }) => campaignId === lead.campaignId);
  const reasons = [topGradeOf(lead, grades), ...ofCampaign].map((grade) => grade?.whyNow);
  return reasons.find(Boolean) ?? null;
}
