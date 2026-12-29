import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { type SendingDto, SendingResponseSchema } from "@huglead/shared/dtos";
import { isUnipileSetUp } from "../engine/vendors/unipile.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { type FlagUser, isFeatureOn } from "../lib/feature-flags.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationMembershipForShellOf } from "../middlewares/organization.middleware.js";
import { sendingService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
} from "./organization-route-common.js";

export const organizationSendingGetRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/sending",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SendingResponseSchema } },
      description:
        "Whether the caller can send from Huglead, the caller's own accounts, and who accepted " +
        "the caller's connection request: `off` when the feature isn't on for them, " +
        "`unavailable` while Huglead has no Unipile key",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

async function sendingOf(organizationId: string, user: FlagUser): Promise<SendingDto> {
  if (!(await isFeatureOn("send-from-huglead", user))) {
    return { status: "off" };
  }

  if (!isUnipileSetUp()) {
    return { status: "unavailable" };
  }

  const member = { organizationId, userId: user.id };
  const [accounts, accepted] = await Promise.all([
    sendingService.listAccounts(member),
    sendingService.listAccepted(member),
  ]);

  return { status: "on", accounts, accepted };
}

export const organizationSendingGetHandler: RouteHandler<
  typeof organizationSendingGetRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const user = requireUser(c);
  await requireOrganizationMembershipForShellOf(organizationId, user.id);

  return c.json({ success: true, data: await sendingOf(organizationId, user) }, httpStatus.OK);
};
