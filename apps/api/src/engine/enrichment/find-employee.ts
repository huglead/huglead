import { type LeadWithContext, repositories } from "@huglead/db";
import { findCampaignProduct } from "../campaign-product.js";
import { textTerms } from "../fingerprint.js";
import { profileHash, removedProfilesOf } from "../person.js";
import type { RecordUsage } from "../usage.js";
import { type EmployeeResult, searchEmployees } from "./people.js";

interface ReachableEmployee extends EmployeeResult {
  profileUrl: string;
}

const LINKEDIN_PROFILE = "https://linkedin.com/in/";
const MIN_WORD_LENGTH = 4;

function longWords(text: string): Set<string> {
  return new Set(textTerms(text).filter((term) => term.length >= MIN_WORD_LENGTH));
}

export function bestEmployee<T extends Pick<EmployeeResult, "details" | "isFounder">>(
  employees: readonly T[],
  icp: string,
): T | undefined {
  const icpWords = longWords(icp);
  const ranked = employees.map((employee) => {
    const titleWords = [...longWords(employee.details.role ?? "")];
    return { employee, shared: titleWords.filter((word) => icpWords.has(word)).length };
  });
  const [best] = ranked.toSorted(
    (a, b) => b.shared - a.shared || Number(b.employee.isFounder) - Number(a.employee.isFounder),
  );

  return best?.employee;
}

async function listReachable(
  employees: readonly EmployeeResult[],
  contactRejected: readonly string[],
): Promise<ReachableEmployee[]> {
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

export async function findEmployee(
  {
    campaignId,
    contactRejected,
    productId,
  }: Pick<LeadWithContext, "campaignId" | "contactRejected" | "productId">,
  companyDomain: string,
  recordUsage: RecordUsage,
): Promise<string | null> {
  const results = await searchEmployees(companyDomain, recordUsage);
  const employees = await listReachable(results, contactRejected);
  const product = await findCampaignProduct(productId, campaignId);
  const best = product === null ? undefined : bestEmployee(employees, product.icp);

  if (best === undefined) {
    return null;
  }

  await repositories.person.createIfMissing(best.profileUrl, {
    ...best.details,
    enrichedAt: null,
  });

  return best.profileUrl;
}
