import type { CampaignProduct } from "@huglead/db";
import type { CustomerTargets, CustomerWords } from "../engine/profile/write-customer.js";
import { reportError } from "../lib/error-reporting.js";
import { askVendor, type VendorRequest } from "./setup-request.js";

export interface CampaignWriters {
  draftTargets: (product: CampaignProduct) => Promise<CustomerTargets | null>;
  draftWords: (product: CampaignProduct) => Promise<CustomerWords | null>;
}

interface CampaignSuggestions {
  hasTargets: boolean;
  settings: CustomerTargets & CustomerWords;
}

const nothingSuggested: CustomerTargets & CustomerWords = {
  exclusions: [],
  keywords: [],
  keywordSuggestions: [],
  targetCompanySizes: [],
  targetCompanyTypes: [],
  targetIndustries: [],
  targetLocations: [],
  targetTitles: [],
};

async function answerOrReport<Answer>(
  ask: () => Promise<Answer>,
  extra: Record<string, unknown>,
): Promise<Answer | null> {
  try {
    return await ask();
  } catch (err) {
    reportError(err, { extra: { ...extra, phase: "campaign_suggestions" } });
    return null;
  }
}

export async function suggestCampaign(
  request: VendorRequest,
  first: CampaignProduct,
  { draftTargets, draftWords, idealCustomer }: CampaignWriters & { idealCustomer: string },
): Promise<CampaignSuggestions> {
  const product = { ...first, ...nothingSuggested, icp: idealCustomer };
  const extra = { productId: first.id };

  const outcome = await answerOrReport(
    async () =>
      askVendor(
        request,
        { product, run: null },
        {
          ask: () =>
            Promise.all([
              answerOrReport(() => draftTargets(product), { ...extra, name: "targets" }),
              answerOrReport(() => draftWords(product), { ...extra, name: "words" }),
            ]),
          name: "targetingDraft",
          secrets: ["OPENROUTER_API_KEY"],
        },
      ),
    extra,
  );
  const [targets, words] = outcome?.status === "answered" ? outcome.answer : [null, null];

  return {
    hasTargets: targets !== null,
    settings: { ...nothingSuggested, ...targets, ...words },
  };
}
