import type { CampaignProduct, OrganizationWithViewerAccess } from "@huglead/db";
import type * as z from "zod";
import {
  campaignNotFound,
  type NamedRecords,
  productNotFound,
} from "../../engine/profile/organization-product.js";
import { parseToolInput, type ToolResult } from "../../engine/tools/define-tool.js";
import type { OnboardingStarter } from "../../services/preview.service.js";

export interface McpCaller extends OnboardingStarter {
  user: OnboardingStarter["user"] & { name: string };
}

export interface SetupCall {
  caller: McpCaller;
  organization: OrganizationWithViewerAccess | null;
  product: CampaignProduct | null;
}

export function assertNamed(
  product: CampaignProduct | null,
  { campaign_id: campaignId, product_id: productId }: NamedRecords,
): void {
  if (productId !== undefined && productId !== product?.id) {
    throw productNotFound();
  }

  if (campaignId !== undefined && campaignId !== product?.campaignId) {
    throw campaignNotFound();
  }
}

export type SetupHandler = (call: SetupCall, input: unknown) => Promise<ToolResult>;

export function setupHandler<TInput extends z.ZodObject>(
  schema: TInput,
  handle: (call: SetupCall, input: z.output<TInput>) => Promise<ToolResult>,
): SetupHandler {
  return async (call, input) => handle(call, parseToolInput(schema, input));
}
