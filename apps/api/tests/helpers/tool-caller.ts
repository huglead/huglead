import type { ToolOrganization } from "../../src/engine/tools/define-tool.js";

export function toolCaller(
  organizationId: string,
  { role = "owner", userId = "user-1" }: Partial<Pick<ToolOrganization, "role" | "userId">> = {},
): ToolOrganization {
  return {
    email: `${userId}@studio.example`,
    ipAddress: "198.51.100.20",
    organizationId,
    role,
    userId,
  };
}
