import { disconnectApps } from "@huglead/auth";
import { prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  ConnectedAppListResponseSchema,
  ErrorResponseSchema,
  SuccessResponseSchema,
  toConnectedAppDto,
  toSuccessResponseDto,
} from "@huglead/shared/dtos";
import * as z from "zod";
import { requireStoredSession } from "../middlewares/session.middleware.js";
import type { AppEnv, RouteHandler } from "./route-common.js";
import { createRoute, requireUser, userLimiter } from "./route-common.js";

const notAuthenticatedResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Not authenticated",
} as const;

export const accountConnectedAppsListRoute = createRoute({
  method: "get",
  path: "/api/account/connected-apps",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ConnectedAppListResponseSchema } },
      description: "The apps the signed-in person allowed to use Huglead, newest first",
    },
    [httpStatus.UNAUTHORIZED]: notAuthenticatedResponse,
  },
});

export const accountConnectedAppsListHandler: RouteHandler<
  typeof accountConnectedAppsListRoute,
  AppEnv
> = async (c) => {
  const user = requireUser(c);
  const connections = await repositories.oauthConsent.listAppsForUser(user.id);

  return c.json(
    { success: true as const, data: connections.map(toConnectedAppDto) },
    httpStatus.OK,
  );
};

export const accountConnectedAppsDisconnectRoute = createRoute({
  method: "delete",
  path: "/api/account/connected-apps/{id}",
  middleware: [userLimiter(time.ONE_MINUTE, 30), requireStoredSession],
  request: {
    params: z.object({ id: z.string().min(1) }),
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description: "The app has no access to the signed-in person's account, also if it never had",
    },
    [httpStatus.UNAUTHORIZED]: notAuthenticatedResponse,
  },
});

export const accountConnectedAppsDisconnectHandler: RouteHandler<
  typeof accountConnectedAppsDisconnectRoute,
  AppEnv
> = async (c) => {
  const user = requireUser(c);
  const { id } = c.req.valid("param");
  await disconnectApps(prisma, { client: { id }, userId: user.id });

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
