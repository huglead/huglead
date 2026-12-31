import type { Product } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { externalImageSrc } from "@huglead/shared/utils";
import { reportError } from "../../lib/error-reporting.js";
import { usageRecorder } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { readXAccount } from "../vendors/socialdata.js";
import { searchCompanies } from "./company-search.js";
import { type LogoLookup, lookUpWebsiteLogo } from "./competitors.js";

export type LogoOwner = Pick<
  Product["competitors"][number],
  "domain" | "linkedinUrl" | "name" | "xHandle"
>;

async function xLogo(handle: string, productId: string): Promise<LogoLookup> {
  const account = await readXAccount(handle, time.TEN_SECONDS, usageRecorder({ productId }));
  const isTheirs = account?.handle.toLowerCase() === handle.toLowerCase();
  const logoUrl = isTheirs ? externalImageSrc(account?.avatarUrl, ["x"]) : null;

  return { isComplete: true, logoUrl };
}

async function linkedInLogo(
  linkedinUrl: string,
  name: string,
  productId: string,
): Promise<LogoLookup> {
  const companies = await searchCompanies(name, productId);
  const company = companies.find((found) => found.linkedinUrl === linkedinUrl);

  return { isComplete: true, logoUrl: company?.logoUrl ?? null };
}

export async function lookUpCompanyLogo(
  { domain, linkedinUrl, name, xHandle }: LogoOwner,
  productId: string,
): Promise<LogoLookup | null> {
  const lookUps = [
    xHandle === null ? null : async () => xLogo(xHandle, productId),
    linkedinUrl === null ? null : async () => linkedInLogo(linkedinUrl, name, productId),
    domain === null ? null : async () => lookUpWebsiteLogo(domain, productId),
  ];
  let hasFailed = false;
  let isCutOff = false;

  for (const lookUp of lookUps.filter((source) => source !== null)) {
    try {
      const { isComplete, logoUrl } = await lookUp();
      isCutOff ||= !isComplete;

      if (logoUrl !== null) {
        return { isComplete: !hasFailed && !isCutOff, logoUrl };
      }
    } catch (err) {
      if (!(err instanceof VendorError)) {
        throw err;
      }

      reportError(err, { extra: { phase: "company_logo", productId } });
      hasFailed = true;
    }
  }

  return hasFailed ? null : { isComplete: !isCutOff, logoUrl: null };
}
