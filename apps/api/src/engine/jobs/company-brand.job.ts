import { lookUpCompanyBrand } from "../enrichment/company-brand.js";
import type { EngineMessageOf } from "../messages.js";

export async function companyBrandJob({
  companyId,
  leadId,
}: EngineMessageOf<"company.brand">): Promise<void> {
  await lookUpCompanyBrand(companyId, leadId);
}
