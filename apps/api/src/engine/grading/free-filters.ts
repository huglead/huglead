import { type CampaignProduct, type Signal, SignalKind, type SignalSource } from "@huglead/db";
import { employerOf } from "../enrichment/company.js";
import { containsPhrase, textTerms } from "../fingerprint.js";
import { BUYER_KINDS, BUYER_SOURCES } from "../profile/searches.js";
import { authorWords } from "../sources/engagement.js";
import { companyTerms } from "../targeting/company-name.js";
import { isCompetitorEmployee, isEmployedAt } from "../targeting/employer.js";
import { isExcludedCompany, isExcludedWebsite } from "../targeting/exclusions.js";
import { hasTargets, type Targets } from "../targeting/targets.js";
import { jobsIn } from "./headline-jobs.js";
import { isOwnPerson, type OwnPeople } from "./own-people.js";

export type FilterReason =
  | "too_old"
  | "own_company"
  | "competitor_employee"
  | "excluded_word"
  | "job_ad"
  | "vendor_promotion";

export type FilterableSignal = Pick<
  Signal,
  | "authorHeadline"
  | "authorMemberUrl"
  | "authorName"
  | "authorProfileUrl"
  | "companyDomain"
  | "companyName"
  | "externalId"
  | "kind"
  | "parentUrl"
  | "postedAt"
  | "source"
  | "text"
>;

export interface FilterProfile
  extends Pick<CampaignProduct, "competitors" | "exclusions" | "name" | "url">, Targets {
  ownPeople: OwnPeople;
}

const LINK = /:\/\/|www\./i;
const PROMOTABLE_KINDS: ReadonlySet<SignalKind> = new Set([
  SignalKind.asking,
  SignalKind.complaining,
  SignalKind.describing,
  SignalKind.engaging,
  SignalKind.engaging_own,
]);
const PROMOTION_PHRASES = [
  "check out our",
  "try our",
  "sign up for our",
  "join our waitlist",
  "start your free trial",
  "get your free",
  "book a demo with",
  "use code",
  "use my code",
  "discount code",
  "dm me for",
  "dm us",
  "link in bio",
  "link in the comments",
].map(textTerms);

const JOB_AD_KINDS: ReadonlySet<SignalKind> = new Set<SignalKind>(BUYER_KINDS);
const JOB_AD_SOURCES: ReadonlySet<SignalSource> = new Set<SignalSource>(BUYER_SOURCES);

function isEmployedBy(headline: string | null, company: string): boolean {
  const name = companyTerms(company);
  const employer = ["at", ...name].join(" ");

  return (
    name.length > 0 &&
    jobsIn(headline, companyTerms).some((job) => job.slice(-name.length - 1).join(" ") === employer)
  );
}

function hasExcludedWord(signal: FilterableSignal, exclusions: readonly string[]): boolean {
  const { authorHeadline, companyName } = signal;
  const fields = [authorWords(signal), authorHeadline ?? ""].map(textTerms);

  return (
    exclusions.some(
      (exclusion) =>
        fields.some((terms) => containsPhrase(terms, textTerms(exclusion))) ||
        isEmployedBy(authorHeadline, exclusion),
    ) || isExcludedCompany(companyName, exclusions)
  );
}

function isVendorPromotion(signal: FilterableSignal): boolean {
  const text = authorWords(signal);

  if (!PROMOTABLE_KINDS.has(signal.kind) || text.includes("?")) {
    return false;
  }

  const terms = textTerms(text);
  const matches = PROMOTION_PHRASES.filter((phrase) => containsPhrase(terms, phrase)).length;

  return matches > 1 || (matches === 1 && LINK.test(text));
}

function isJobAd({ kind, source }: FilterableSignal, gradedKind: SignalKind | null): boolean {
  return JOB_AD_SOURCES.has(source) && JOB_AD_KINDS.has(kind) && gradedKind === SignalKind.hiring;
}

export function findFilterReason(
  signal: FilterableSignal,
  product: FilterProfile,
  postedAfter: Date,
  gradedKind: SignalKind | null = null,
): FilterReason | null {
  if (signal.postedAt < postedAfter) {
    return "too_old";
  }

  const { competitors, name, ownPeople, url } = product;
  const personKey = signal.authorProfileUrl ?? "";
  const employer = employerOf({ person: null, personKey, topSignal: signal });

  if (
    isEmployedAt(employer, { domain: url, linkedinUrl: null, name }) ||
    isOwnPerson(signal, ownPeople)
  ) {
    return "own_company";
  }

  if (isCompetitorEmployee(employer, competitors)) {
    return "competitor_employee";
  }

  if (
    hasExcludedWord(signal, product.exclusions) ||
    (hasTargets(product) && isExcludedWebsite(signal.companyDomain, product.exclusions))
  ) {
    return "excluded_word";
  }

  if (isJobAd(signal, gradedKind)) {
    return "job_ad";
  }

  return isVendorPromotion(signal) ? "vendor_promotion" : null;
}
