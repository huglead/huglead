import { productLimits } from "@huglead/shared/constants";
import type { CompanyDetailsDto } from "@huglead/shared/dtos";
import {
  companyAddress,
  keptLogo,
  linkedinCompanyUrl,
  xHandle as typedXHandle,
} from "@huglead/shared/utils";
import {
  cleanName,
  competitorProblems,
  NO_COMPETITOR,
  NO_PROBLEMS,
  typedCompetitor,
  type CompanyPage,
  type Competitor,
  type CompetitorField,
  type CompetitorProblems,
  type OwnCompany,
} from "./competitors";
import { limitNotice } from "./typed-values";

interface PickedCompany extends CompanyPage {
  previousPage: string | null;
}

export interface CompetitorDraft {
  emptied: Partial<Record<"domain" | "xHandle", null>>;
  picked: PickedCompany | null;
  stored: Competitor | null;
  typed: Readonly<Partial<Record<CompetitorField, string>>>;
}

export interface CompetitorContext {
  others: readonly Competitor[];
  own: OwnCompany | null;
}

interface CheckedCompetitor {
  competitor: Competitor;
  problems: CompetitorProblems | null;
}

const PROBLEM_ORDER: readonly CompetitorField[] = ["name", "website", "linkedin", "x"];
const UNUSABLE_ADDRESS =
  "Use the company's own website, or a page such as linkedin.com/company/acme.";

export function competitorDraft(stored: Competitor | null): CompetitorDraft {
  return { emptied: {}, picked: null, stored, typed: {} };
}

export function withStored(draft: CompetitorDraft, stored: Competitor | null): CompetitorDraft {
  return { ...draft, stored };
}

function knownCompetitor(
  { emptied, picked, stored }: CompetitorDraft,
  details: CompanyDetailsDto | null,
): Competitor {
  const before = { ...(stored ?? NO_COMPETITOR), ...emptied };

  if (picked === null) {
    return before;
  }

  const { linkedinUrl, name, previousPage } = picked;
  const otherPage = [previousPage, before.linkedinUrl].find(
    (page) => page !== null && page !== linkedinUrl,
  );
  const kept = otherPage === undefined ? before : NO_COMPETITOR;
  const links = { domain: details?.domain ?? kept.domain, linkedinUrl };

  return {
    ...links,
    name,
    logoUrl:
      details?.logoUrl ??
      keptLogo({ ...before, linkedinUrl: otherPage ?? before.linkedinUrl }, links),
    xHandle: details?.xHandle ?? kept.xHandle,
  };
}

export function shownFields(
  draft: CompetitorDraft,
  details: CompanyDetailsDto | null,
): Record<CompetitorField, string> {
  const { domain, linkedinUrl, name, xHandle } = knownCompetitor(draft, details);

  return {
    linkedin: linkedinUrl?.replace("https://", "") ?? "",
    name,
    website: domain ?? "",
    x: xHandle === null ? "" : `@${xHandle}`,
    ...draft.typed,
  };
}

export function withTyped(
  draft: CompetitorDraft,
  field: CompetitorField,
  text: string,
): CompetitorDraft {
  return { ...draft, typed: { ...draft.typed, [field]: text } };
}

export function withPicked(
  { emptied, picked, stored, typed }: CompetitorDraft,
  { linkedinUrl, name }: CompanyPage,
): CompetitorDraft {
  const { website, x } = typed;
  const isWebsiteEmptied = website?.trim() === "";
  const isXEmptied = x?.trim() === "";

  return {
    emptied: {
      ...emptied,
      ...(isWebsiteEmptied ? { domain: null } : {}),
      ...(isXEmptied ? { xHandle: null } : {}),
    },
    picked: {
      linkedinUrl,
      name,
      previousPage: picked?.previousPage ?? stored?.linkedinUrl ?? null,
    },
    stored,
    typed: {
      ...(website === undefined || isWebsiteEmptied ? {} : { website }),
      ...(x === undefined || isXEmptied ? {} : { x }),
    },
  };
}

export function withSortedAddress(draft: CompetitorDraft): CompetitorDraft {
  const text = draft.typed.name ?? "";
  const competitor = companyAddress(text) === null ? null : typedCompetitor(text);

  if (competitor === null) {
    return draft;
  }

  const { domain, linkedinUrl, name } = competitor;

  return {
    ...draft,
    typed: {
      ...draft.typed,
      name,
      ...(domain === null ? {} : { website: domain }),
      ...(linkedinUrl === null ? {} : { linkedin: linkedinUrl.replace("https://", "") }),
    },
  };
}

function nameProblem(name: string): string | null {
  if (cleanName(name) === "") {
    return "Enter the company's name";
  }

  return companyAddress(name)?.type === "unusable" ? UNUSABLE_ADDRESS : null;
}

function typedDomain(text: string): string | null {
  const address = companyAddress(text);
  return address?.type === "website" ? address.domain : null;
}

function typedPage(text: string): string | null {
  const linkedinUrl = linkedinCompanyUrl(text);
  return (linkedinUrl?.length ?? 0) > productLimits.account.MAX_LENGTH ? null : linkedinUrl;
}

export function checkedCompetitor(
  unsorted: CompetitorDraft,
  details: CompanyDetailsDto | null,
  { others, own }: CompetitorContext,
): CheckedCompetitor {
  const draft = withSortedAddress(unsorted);
  const known = knownCompetitor(draft, details);
  const { linkedin, name = known.name, website, x } = draft.typed;
  const read = (
    text: string | undefined,
    before: string | null,
    account: (text: string) => string | null,
  ) => (text === undefined ? before : text.trim() === "" ? null : account(text));
  const links = {
    domain: read(website, known.domain, typedDomain),
    linkedinUrl: read(linkedin, known.linkedinUrl, typedPage),
  };
  const competitor: Competitor = {
    ...links,
    name: cleanName(name),
    logoUrl: keptLogo(known, links),
    xHandle: read(x, known.xHandle, typedXHandle),
  };
  const isUnread = (text: string | undefined, account: string | null) =>
    (text ?? "").trim() !== "" && account === null;
  const repeats = competitorProblems(competitor, others, own);
  const problems: CompetitorProblems = {
    linkedin: isUnread(linkedin, competitor.linkedinUrl)
      ? "Use a company page, such as linkedin.com/company/acme"
      : repeats.linkedin,
    name:
      nameProblem(name) ??
      repeats.name ??
      (others.length >= productLimits.competitors.MAX_ITEMS
        ? limitNotice(productLimits.competitors.MAX_ITEMS)
        : null),
    website: isUnread(website, competitor.domain)
      ? "Use a website, such as acme.com"
      : repeats.website,
    x: isUnread(x, competitor.xHandle) ? "Use a handle, such as @acme" : repeats.x,
  };

  return { competitor, problems: firstProblem(problems) === null ? null : problems };
}

export function firstProblem(problems: CompetitorProblems): CompetitorField | null {
  return PROBLEM_ORDER.find((field) => problems[field] !== null) ?? null;
}

export function pickProblems(
  { linkedinUrl, name }: CompanyPage,
  { others, own }: CompetitorContext,
): CompetitorProblems | null {
  const { linkedin, name: repeat } = competitorProblems(
    { ...NO_COMPETITOR, linkedinUrl, name },
    others,
    own,
  );

  return linkedin === null && repeat === null ? null : { ...NO_PROBLEMS, linkedin, name: repeat };
}
