import type { OpenAPIHono } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { isAdaptlyPostSignature } from "../engine/vendors/adaptlypost-webhook.js";
import type { AppEnv } from "../lib/factory.js";
import { ipLimiter } from "../middlewares/limiter.middleware.js";
import type { AdaptlyPostWebhookService } from "../services/adaptlypost-webhook.service.js";

export interface AdaptlyPostWebhookDeps {
  adaptlyPostWebhookService: AdaptlyPostWebhookService;
}

export function registerAdaptlyPostWebhookRoute(
  app: OpenAPIHono<AppEnv>,
  { adaptlyPostWebhookService }: AdaptlyPostWebhookDeps,
): void {
  app.post(
    "/api/webhooks/adaptlypost",
    ipLimiter(time.ONE_MINUTE, 600, { failClosed: true }),
    async (c) => {
      const rawBody = new Uint8Array(await c.req.arrayBuffer());
      const isSigned = isAdaptlyPostSignature(rawBody, {
        signature: c.req.header("x-adaptly-signature"),
        timestamp: c.req.header("x-adaptly-timestamp"),
      });
      const isTaken = isSigned && (await adaptlyPostWebhookService.take(rawBody)) === "taken";

      return isTaken
        ? c.json({ success: true }, httpStatus.OK)
        : c.json({ success: false }, httpStatus.BAD_REQUEST);
    },
  );
}
