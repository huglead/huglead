import { type Campaign, type Product, repositories } from "@huglead/db";
import { cutAtWord } from "../untrusted-text.js";

interface NewsSearch {
  product: Product;
  questions: string[];
}

const MAX_KEYWORDS = 10;
const MAX_LENGTH = 500;
const MIN_LENGTH = 2;

export function newsQuestionsOf(
  { description, industry }: Pick<Product, "description" | "industry">,
  campaigns: ReadonlyArray<Pick<Campaign, "icp" | "keywords" | "status" | "targetIndustries">>,
): string[] {
  const active = campaigns.filter(({ status }) => status === "active");
  const industries = new Set(active.flatMap(({ targetIndustries }) => targetIndustries));
  const keywords = new Set(active.flatMap((campaign) => campaign.keywords));
  const market = industry?.trim() || (description ?? "");
  const customers = [...active.map(({ icp }) => icp.trim()), [...industries].join(", ")]
    .filter((text) => text !== "")
    .join(" ");
  const topics = [...keywords].slice(0, MAX_KEYWORDS).join(", ");

  return [market, customers, topics]
    .map((question) => cutAtWord(question, MAX_LENGTH))
    .filter(({ length }) => length >= MIN_LENGTH);
}

export async function readNewsSearch(organizationId: string): Promise<NewsSearch | null> {
  const [product, campaigns] = await Promise.all([
    repositories.product.findByOrganizationId(organizationId),
    repositories.campaign.listByOrganizationId(organizationId),
  ]);
  const questions = product === null ? [] : newsQuestionsOf(product, campaigns);

  return product === null || questions.length === 0 ? null : { product, questions };
}
