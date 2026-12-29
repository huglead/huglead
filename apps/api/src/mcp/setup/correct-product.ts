import type { CampaignProduct } from "@huglead/db";
import { errors } from "@huglead/shared/constants";
import { isPlanningPreview } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import { isAsRead } from "../../engine/profile/profile-version.js";
import { isRefusal } from "../../engine/tools/campaign-answer.js";
import type { ToolResult } from "../../engine/tools/define-tool.js";
import {
  CHANGED_MEANWHILE,
  toProductChanges,
  updateProductInput,
} from "../../engine/tools/update-product.tool.js";
import { productService } from "../../services/index.js";
import { currentSetup, describeSetup, type SetupState } from "./setup-answer.js";
import { assertNamed, setupHandler } from "./setup-call.js";
import { setupStageOf } from "./setup-stage.js";

const STILL_WORKING = "Nothing was changed, because Huglead is still working on it.";

function keepCustomer(
  { icp, offer }: CampaignProduct,
  changes: UpdateProductBody,
): UpdateProductBody {
  return offer === ""
    ? changes
    : {
        ...changes,
        offer: changes.offer ?? offer,
        idealCustomer: changes.idealCustomer ?? icp,
      };
}

async function refuseOutdated(state: SetupState): Promise<ToolResult> {
  const { next_step: news, status } = CHANGED_MEANWHILE;
  return { ...(await describeSetup(state, news)), status };
}

export const correctProduct = setupHandler(updateProductInput, async (call, input) => {
  const { organization, product } = call;

  assertNamed(product, input);

  const stage = setupStageOf(product);

  if (organization === null || product === null || stage === "no_product") {
    return describeSetup(call);
  }

  if (stage === "working" || isPlanningPreview(product)) {
    return describeSetup(call, STILL_WORKING);
  }

  const isAsSeen = (current: CampaignProduct) =>
    isAsRead(current, { isOfCompany: false, version: input.version });

  if (!isAsSeen(product)) {
    return refuseOutdated(call);
  }

  const { id: organizationId } = organization;

  if (product.status === "building") {
    await productService.startManually(organizationId, undefined);
  }

  const isPastTargeting = stage === "preview" || stage === "payment";

  try {
    const updated = await productService.updateOfOrganization(
      organizationId,
      (current) => {
        const changes = toProductChanges(input, current);
        return isPastTargeting ? keepCustomer(current, changes) : changes;
      },
      { isAsSeen },
    );

    if (stage === "targeting_to_confirm" && product.offer !== "" && updated.offer === "") {
      await productService.saveOnboardingStep(organizationId, { step: "goals" });
    }
  } catch (err) {
    if (isRefusal(err, errors.PRODUCT_CHANGED)) {
      return refuseOutdated(await currentSetup(organizationId));
    }

    throw err;
  }

  return describeSetup(await currentSetup(organizationId));
});
