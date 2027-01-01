-- DropIndex
DROP INDEX "company_domain_key";

-- CreateIndex
CREATE INDEX "company_domain_idx" ON "company"("domain");
