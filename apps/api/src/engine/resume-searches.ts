import { repositories } from "@huglead/db";
import { engineConstants } from "./constants.js";
import { dispatchDueQueries } from "./dispatcher.js";
import { accountLeadLimit } from "./lead-limit.js";
import { resumePaidWork } from "./preview/resume-paid-work.js";
import { reportFailure } from "./report-failure.js";

async function resumeStarted(organizationId: string): Promise<void> {
  const product = await repositories.product.findByOrganizationId(organizationId);
  const access = product === null ? null : await repositories.engineAccess.ofProduct(product.id);

  if (access?.isPaying === true) {
    await resumePaidWork(organizationId);
  }
}

export async function resumeStoppedSearches(): Promise<void> {
  const organizationIds = await repositories.organization.liftLeadLimit({
    accountLimit: await accountLeadLimit(),
    take: engineConstants.liftedLimitsPerTick,
  });

  if (organizationIds.length === 0) {
    return;
  }

  await Promise.all(
    organizationIds.map((organizationId) =>
      reportFailure("engine_lead_limit", () => resumeStarted(organizationId), { organizationId }),
    ),
  );
  await dispatchDueQueries();
}
