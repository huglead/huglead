import { type LeadWithContext, repositories } from "@huglead/db";
import { findCampaignProduct } from "../campaign-product.js";
import { textTerms } from "../fingerprint.js";
import { profileHash, removedProfilesOf } from "../person.js";
import type { RecordUsage } from "../usage.js";
import { seatOf } from "./current-job.js";
import { type EmployeeResult, searchEmployees } from "./people.js";

export type Reachable<T> = T & { profileUrl: string };
type LeadToFill = Pick<LeadWithContext, "campaignId" | "contactRejected" | "productId">;

const LINKEDIN_PROFILE = "https://linkedin.com/in/";
const MIN_WORD_LENGTH = 4;
const FOUNDER_WORD = /^(?:co)?founders?$/;

function longWords(text: string): Set<string> {
  return new Set(textTerms(text).filter((term) => term.length >= MIN_WORD_LENGTH));
}

function roleWords(role: string | null): string[] {
  const isFounder = seatOf(role) === "founder";
  return [...longWords(role ?? "")].filter((word) => isFounder || !FOUNDER_WORD.test(word));
}

export function rankEmployees<T extends Pick<EmployeeResult, "details" | "isFounder">>(
  employees: readonly T[],
  icp: string,
): T[] {
  const icpWords = longWords(icp);
  const ranked = employees.map((employee) => {
    const shared = roleWords(employee.details.role).filter((word) => icpWords.has(word)).length;
    return { employee, shared };
  });

  return ranked
    .toSorted(
      (a, b) => b.shared - a.shared || Number(b.employee.isFounder) - Number(a.employee.isFounder),
    )
    .map(({ employee }) => employee);
}

async function listReachable<T extends EmployeeResult>(
  employees: readonly T[],
  contactRejected: readonly string[],
): Promise<Array<Reachable<T>>> {
  const removed = await removedProfilesOf(employees.flatMap(({ profileUrls }) => profileUrls));
  const isLeftOut = (url: string) => removed.has(url) || contactRejected.includes(profileHash(url));

  return employees.flatMap((employee) => {
    const { profileUrls } = employee;
    const profileUrl =
      profileUrls.find((url) => url.startsWith(LINKEDIN_PROFILE)) ?? profileUrls[0];

    return profileUrl === undefined || profileUrls.some(isLeftOut)
      ? []
      : [{ ...employee, profileUrl }];
  });
}

export async function rankReachable<T extends EmployeeResult>(
  employees: readonly T[],
  { campaignId, contactRejected, productId }: LeadToFill,
): Promise<Array<Reachable<T>>> {
  const reachable = await listReachable(employees, contactRejected);
  const product = await findCampaignProduct(productId, campaignId);

  return product === null ? [] : rankEmployees(reachable, product.icp);
}

export async function findEmployee(
  lead: LeadToFill,
  companyDomain: string,
  recordUsage: RecordUsage,
): Promise<string | null> {
  const [best] = await rankReachable(await searchEmployees(companyDomain, recordUsage), lead);

  if (best === undefined) {
    return null;
  }

  await repositories.person.createIfMissing(best.profileUrl, {
    ...best.details,
    enrichedAt: null,
  });

  return best.profileUrl;
}
