-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "knownEmailAddress" TEXT;
ALTER TABLE "lead_step" ADD COLUMN "knownProfileAddress" TEXT;

-- CreateIndex
CREATE INDEX "lead_step_knownEmailAddress_idx" ON "lead_step"("knownEmailAddress");

-- CreateIndex
CREATE INDEX "lead_step_knownProfileAddress_idx" ON "lead_step"("knownProfileAddress");
