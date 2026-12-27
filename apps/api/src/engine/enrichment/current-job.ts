import { isOnDomain } from "@huglead/shared/utils";
import { isSameCompanyName } from "../targeting/company-name.js";

export interface Employer {
  domain: string | null;
  name: string | null;
}

export interface CurrentJob {
  companyDomain: string | null;
  companyName: string | null;
  startedAt: StartDate | null;
  title: string | null;
}

interface StartDate {
  month?: number | null;
  year: number;
}

interface CurrentJobs<T extends CurrentJob> {
  /** The job the source itself calls the current one, when it names one. */
  main: T | null;
  others: readonly T[];
}

const SIDE_SEAT =
  /\b(?:advis[eo]rs?|advisory|ambassadors?|board|investors?(?!\s+relations)|mentors?|non[\s-]?executive|trustees?|volunteers?)\b/i;
const MAIN_WORK = /\b(?:ceo|cfo|chief|(?:co)?founders?|coo|cto|owners?|partners?|president)\b/i;

function isSideSeat({ title }: CurrentJob): boolean {
  return title !== null && SIDE_SEAT.test(title) && !MAIN_WORK.test(title);
}

export function isJobAt(
  { companyDomain, companyName }: Pick<CurrentJob, "companyDomain" | "companyName">,
  { domain, name }: Employer,
): boolean {
  const isSameSite =
    companyDomain !== null &&
    domain !== null &&
    (isOnDomain(companyDomain, domain) || isOnDomain(domain, companyDomain));

  return isSameSite || isSameCompanyName(companyName ?? "", name ?? "");
}

function preferred<T extends CurrentJob>(
  jobs: readonly T[],
  isBetter: (job: T) => boolean,
): readonly T[] {
  const better = jobs.filter(isBetter);
  return better.length > 0 ? better : jobs;
}

function monthsOf(date: StartDate | null): number {
  return date === null ? -1 : date.year * 12 + (date.month ?? 0);
}

/** A person can hold several jobs at once, and the vendor's main one can be a board seat. */
export function currentJobOf<T extends CurrentJob>(
  { main, others }: CurrentJobs<T>,
  employer: Employer,
): T | null {
  const jobs = main === null ? others : [main, ...others];
  const known = preferred(jobs, (job) => isJobAt(job, employer));
  const real = preferred(known, (job) => !isSideSeat(job));
  const [latest = null] = real.toSorted(
    (left, right) => monthsOf(right.startedAt) - monthsOf(left.startedAt),
  );

  return main !== null && real.includes(main) ? main : latest;
}
