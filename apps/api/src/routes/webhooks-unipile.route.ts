import type { OpenAPIHono } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { bodyLimit } from "hono/body-limit";
import { httpRequest } from "../constants/http-request.constant.js";
import { isUnipileSignature } from "../engine/vendors/unipile-webhook.js";
import { isUnipileSetUp } from "../engine/vendors/unipile.js";
import type { AppEnv } from "../lib/factory.js";
import { ipLimiter } from "../middlewares/limiter.middleware.js";
import type { UnipileWebhookService } from "../services/unipile-webhook.service.js";

export interface UnipileWebhookDeps {
  unipileWebhookService: UnipileWebhookService;
}

export function registerUnipileWebhookRoute(
  app: OpenAPIHono<AppEnv>,
  { unipileWebhookService }: UnipileWebhookDeps,
): void {
  app.post(
    httpRequest.UNIPILE_WEBHOOK_PATH,
    ipLimiter(time.ONE_MINUTE, 600, { failClosed: true }),
    bodyLimit({ maxSize: httpRequest.UNIPILE_WEBHOOK_LIMIT_BYTES }),
    async (c) => {
      if (!isUnipileSetUp()) {
        return c.json({ success: false }, httpStatus.UNAUTHORIZED);
      }

      const rawBody = new Uint8Array(await c.req.arrayBuffer());

      if (!isUnipileSignature(rawBody, c.req.header("unipile-signature"))) {
        return c.json({ success: false }, httpStatus.UNAUTHORIZED);
      }

      const outcome = await unipileWebhookService.take(rawBody);

      return outcome === "taken"
        ? c.json({ success: true }, httpStatus.OK)
        : c.json({ success: false }, httpStatus.BAD_REQUEST);
    },
  );
}
