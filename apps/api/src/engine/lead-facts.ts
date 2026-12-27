import {
  type Company,
  foundLeadStatuses,
  type Lead,
  LeadStatus,
  type LeadWithContext,
  type Person,
  type Signal,
  type SignalGradeWithSignal,
  type UnsentLead,
} from "@huglead/db";
import { companyAddress } from "@huglead/shared/utils";
import { plainBio } from "./enrichment/bio.js";
import { companiesOf, knownCompanyOf } from "./enrichment/company.js";
import { type Employer, isJobAt } from "./enrichment/current-job.js";
import { canonicalProfileUrl, isLinkedInPerson, isReadableLinkedIn, isXPerson } from "./person.js";
import { sourceNames } from "./source-names.js";
import { cleanUntrustedField } from "./untrusted-text.js";
import { parseWebUrl } from "./web-url.js";

type PersonFacts = Pick<Person, keyof NonNullable<UnsentLead["person"]>>;
type ContactFacts = PersonFacts & { employer: Pick<Company, "domain"> | null };
export type TypedDetails = Pick<
  Lead,
  | "editedCompany"
  | "editedEmail"
  | "editedLinkedinUrl"
  | "editedName"
  | "editedPosition"
  | "editedXUrl"
>;

export const NOTHING_TYPED: TypedDetails = {
  editedCompany: null,
  editedEmail: null,
  editedLinkedinUrl: null,
  editedName: null,
  editedPosition: null,
  editedXUrl: null,
};

/** What is known about who is behind a lead, from every place it can come from. */
export interface ContactLead extends TypedDetails {
  contactPerson: ContactFacts | null;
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
    | "source"
    | "url"
  > | null;
}

/** Money is only spent on a lead that is prepared and was not put aside. */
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

/** The company a member typed, as a website when it reads like one. */
export function typedEmployerOf(company: string): Employer {
  const address = companyAddress(company);
  return address?.type === "website"
    ? { domain: address.domain, name: null }
    : { domain: null, name: company };
}

function canonical(urls: ReadonlyArray<string | null | undefined>): string[] {
  return urls.flatMap((url) => canonicalProfileUrl(url ?? "") ?? []);
}

/** Whether the added or found LinkedIn profile is another one than the lead was found with. */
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

  // LinkedIn writes one address in two ways, so an unreadable one can be the same person's.
  return (
    own.some(isReadableLinkedIn) &&
    (editedLinkedinUrl !== null || current.some(isReadableLinkedIn)) &&
    !current.some((url) => own.includes(url))
  );
}

/** Whether the person behind the lead now is somebody else than the one it was found with. */
export function isSomeoneElse(lead: ContactLead): boolean {
  return lead.contactPerson !== null && hasOtherLinkedIn(lead);
}

/** The post, for what it says about its author, unless somebody else is behind the lead. */
export function authorOf<T>(lead: ContactLead & { topSignal: T | null }): T | null {
  return isSomeoneElse(lead) ? null : lead.topSignal;
}

/** The person a lead was found with, unless somebody else is behind it. */
function ownPersonOf(lead: ContactLead): PersonFacts | null {
  return isSomeoneElse(lead) ? null : lead.person;
}

function shownJobOf(lead: ContactLead): Pick<PersonFacts, "company" | "companyId" | "role"> {
  const { contactPerson, editedCompany, editedPosition } = lead;
  const isContactJobKnown = (contactPerson?.company ?? contactPerson?.role ?? null) !== null;
  const found = isContactJobKnown ? contactPerson : ownPersonOf(lead);
  const job = {
    company: found?.company ?? null,
    companyId: found?.companyId ?? null,
    role: editedPosition ?? found?.role ?? null,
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

  // A role at another company would read as a role at the one that was typed.
  return {
    company: editedCompany,
    companyId: null,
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

/**
 * Who a lead is, as its organization sees it: what a member typed, then the person found from
 * that, then the person the lead was found with, as long as those can be the same one. What is
 * typed must never be stored on a `Person` or a `Company`, because other organizations share those.
 */
export function shownPersonOf(lead: ContactLead): ShownPerson {
  const { contactPerson, editedEmail, editedLinkedinUrl, editedName, editedXUrl } = lead;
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
    location: contactPerson?.location ?? person?.location ?? null,
    name: editedName ?? contactPerson?.name ?? person?.name ?? null,
    // The account a lead was found with stays the one that is shown.
    xUrl: editedXUrl ?? [...found, ...contact].find(isXPerson) ?? null,
  };
}

type EmployedLead = ContactLead & Omit<Parameters<typeof knownCompanyOf>[0], "person">;

export function shownCompanyOf(lead: EmployedLead): ReturnType<typeof knownCompanyOf> {
  return knownCompanyOf({ ...lead, person: shownPersonOf(lead), topSignal: authorOf(lead) });
}

export async function shownCompaniesOf(
  leads: ReadonlyArray<EmployedLead & Pick<Lead, "id">>,
): Promise<Map<string, Company>> {
  return companiesOf(
    leads.map((lead) => ({ ...lead, person: shownPersonOf(lead), topSignal: authorOf(lead) })),
  );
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

export function leadPositionOf(lead: TitledLead): string | null {
  const { headline, role } = shownPersonOf(lead);
  return plainBio(role ?? headline ?? authorOf(lead)?.authorHeadline);
}

export function profileUrlOf(lead: ContactLead): string | null {
  const { person, personKey } = lead;
  const { linkedinUrl, xUrl } = shownPersonOf(lead);
  const known = linkedinUrl ?? person?.profileUrl ?? xUrl;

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
