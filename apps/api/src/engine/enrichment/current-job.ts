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
  main: T | null;
  others: readonly T[];
}

export type Seat = "ceo" | "founder" | "other" | "side";

const SIDE_SEAT =
  /\b(?:advis[eo]rs?|advisory|ambassadors?|board|investors?(?!\s+relations)|mentors?|non[\s-]?executive|trustees?|volunteers?)\b/i;
const MAIN_WORK = /\b(?:ceo|cfo|chief|(?:co)?founder|coo|cto|owners?|partners?|president)\b/i;
const FOUNDER = /\b(?:co)?founder\b/i;
const CEO = /\b(?:ceo|chief executive)\b/i;

const LEADER =
  "(?:(?:co[\\s-]?)?founders?|c[efot]os?|chief\\s(?:executive|(?:\\w+\\s){1,2}officers?)|owners?|partners?|presidents?)";
const LEADERS = `${LEADER}(?:\\s?(?:&|/|\\+|\\band\\b)\\s?${LEADER})*`;

// "Advisor to our CEO", "Former Co-Founder" and "Founder's Associate" name a role the person doesn't hold.
const ROLE_NOT_HELD = new RegExp(
  [
    `\\b(?:for|of|to)\\s(?:(?!and\\b)\\w[\\w'’-]*\\s){0,3}${LEADERS}\\b`,
    `\\b(?:ex|former(?:ly)?|past|previous(?:ly)?)[\\s-]${LEADERS}\\b`,
    `\\b${LEADERS}(?:['’]s?)?\\s(?:(?:executive|personal)\\s)?(?:assistant|associate|office)\\b`,
  ].join("|"),
  "gi",
);

export function seatOf(title: string | null): Seat {
  const held = (title ?? "").replace(ROLE_NOT_HELD, " ");

  if (FOUNDER.test(held)) {
    return "founder";
  }

  if (CEO.test(held)) {
    return "ceo";
  }

  return SIDE_SEAT.test(held) && !MAIN_WORK.test(held) ? "side" : "other";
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

export function currentJobOf<T extends CurrentJob>(
  { main, others }: CurrentJobs<T>,
  employer: Employer,
): T | null {
  const jobs = main === null ? others : [main, ...others];
  const known = preferred(jobs, (job) => isJobAt(job, employer));
  const real = preferred(known, ({ title }) => seatOf(title) !== "side");
  const [latest = null] = real.toSorted(
    (left, right) => monthsOf(right.startedAt) - monthsOf(left.startedAt),
  );

  return main !== null && real.includes(main) ? main : latest;
}
