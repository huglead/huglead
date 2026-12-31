import "dotenv/config";
import { afterAll, afterEach } from "vitest";
import { failOnRefusedRequests, installOutboundGuard } from "./helpers/outbound-guard.js";

process.env.E2E = "true";
process.env.NODE_ENV = process.env.NODE_ENV ?? "test";
process.env.APP_ENV = "production";
process.env.MCP_BASE_URL = "";
process.env.POSTHOG_KEY = "";
process.env.PADDLE_ORGANIZATION_PLAN_PRODUCT_ID = "";
process.env.ADAPTLYPOST_API_KEY = "";
process.env.ADAPTLYPOST_BASE_URL = "";
process.env.ADAPTLYPOST_WEBHOOK_SECRET = "";
process.env.APIFY_TOKEN = "";
process.env.CONTEXT_DEV_API_KEY = "";
process.env.FEATURE_FLAGS_ON = "";
process.env.LICENSE_KEY = "";
process.env.OPENROUTER_API_KEY = "";
process.env.SOCIALDATA_API_KEY = "";
process.env.SOCIAL_POSTS_MODEL = "";
process.env.TREG_TOKEN = "";
process.env.UNIPILE_API_KEY = "";
process.env.UNIPILE_BASE_URL = "";
process.env.UNIPILE_WEBHOOK_SECRET = "";
process.env.WEBHOOK_SECRET = "";

installOutboundGuard();
afterEach(failOnRefusedRequests);
afterAll(failOnRefusedRequests);
