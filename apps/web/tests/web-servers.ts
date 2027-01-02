import { time } from "@huglead/shared/constants";
import type { PlaywrightTestConfig } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import {
  apiBaseUrl,
  apiInspectorPort,
  apiPort,
  fakeAdaptlyPostOrigin,
  fakeAdaptlyPostPort,
  fakeInboxkitOrigin,
  fakeInboxkitPort,
  fakeUnipileOrigin,
  fakeUnipilePort,
  stateWorkerInspectorPort,
  stateWorkerPort,
  webOrigin,
  webPort,
} from "./ports";

type WebServers = NonNullable<PlaywrightTestConfig["webServer"]>;

export const e2eCdnUrl = "https://dev.cdn.huglead.com";

const apiEnvFile = path.resolve(import.meta.dirname, "../../api/.env");

const adaptlyPostApiKey = "e2e-adaptlypost-key";
const adaptlyPostWebhookSecret = "e2e-adaptlypost-webhook-secret";
const inboxkitApiKey = "e2e-inboxkit-key";
const inboxkitWorkspaceId = "e2e-inboxkit-workspace";
const unipileApiKey = "e2e-unipile-key";
const unipileWebhookSecret = "e2e-unipile-webhook-secret";

const domainRegistrant = {
  first_name: "Ada",
  last_name: "Invented",
  email: "domains@huglead.example",
  phone: "+12025550100",
  address_line1: "1 Invented Street",
  city: "Springfield",
  state: "IL",
  country: "US",
  postal_code: "62701",
};

const apiVars: Readonly<Record<string, string>> = {
  ADAPTLYPOST_API_KEY: adaptlyPostApiKey,
  ADAPTLYPOST_BASE_URL: `${fakeAdaptlyPostOrigin}/post/api/v1`,
  ADAPTLYPOST_WEBHOOK_SECRET: adaptlyPostWebhookSecret,
  APIFY_TOKEN: "",
  APP_URL: webOrigin,
  BASE_URL: apiBaseUrl,
  BETTER_AUTH_URL: apiBaseUrl,
  CDN_URL: e2eCdnUrl,
  CONTEXT_DEV_API_KEY: "",
  COOKIE_DOMAIN: "localhost",
  CORS_ORIGIN: webOrigin,
  DOMAIN_REGISTRANT: JSON.stringify(domainRegistrant),
  E2E: "true",
  FEATURE_FLAGS_ON: "campaign-sequence,mailboxes,send-from-huglead",
  GOOGLE_OAUTH_CLIENT_ID: "e2e-google-client-id",
  GOOGLE_OAUTH_CLIENT_SECRET: "e2e-google-client-secret",
  INBOXKIT_API_KEY: inboxkitApiKey,
  INBOXKIT_BASE_URL: `${fakeInboxkitOrigin}/v1/api`,
  INBOXKIT_EVENTS_SECRET: "e2e-inboxkit-events-secret",
  INBOXKIT_WORKSPACE_ID: inboxkitWorkspaceId,
  LICENSE_KEY: "",
  MCP_BASE_URL: "",
  OPENROUTER_API_KEY: "",
  PADDLE_API_KEY: "",
  PADDLE_WEBHOOK_SECRET: "",
  POSTHOG_KEY: "",
  RESEND_API_KEY: "re_e2e_test_key",
  SOCIALDATA_API_KEY: "",
  SOCIAL_POSTS_MODEL: "",
  TREG_TOKEN: "",
  UNIPILE_API_KEY: unipileApiKey,
  UNIPILE_BASE_URL: `${fakeUnipileOrigin}/v2`,
  UNIPILE_WEBHOOK_SECRET: unipileWebhookSecret,
  WEBHOOK_SECRET: "",
};

const varsFromEnvFile: ReadonlySet<string> = new Set([
  "APP_ENV",
  "BETTER_AUTH_SECRET",
  "NODE_ENV",
  "PADDLE_ENVIRONMENT",
  "PADDLE_ORGANIZATION_PLAN_PRODUCT_ID",
  "R2_ACCOUNT_ID",
  "R2_ENDPOINT",
  "R2_FORCE_PATH_STYLE",
  "R2_PUBLIC_ACCESS_KEY_ID",
  "R2_PUBLIC_BUCKET",
  "R2_PUBLIC_SECRET_ACCESS_KEY",
  "RELEASE",
  "SLOW_REQUEST_LOG_MS",
  "TURNSTILE_SECRET_KEY",
]);

function assertNoUnknownApiVars(): void {
  const unknown = Object.entries(parseEnv(fs.readFileSync(apiEnvFile, "utf8")))
    .filter(([key, value]) => value !== "" && !(key in apiVars) && !varsFromEnvFile.has(key))
    .map(([key]) => key);

  if (unknown.length > 0) {
    throw new Error(
      `apps/api/.env sets ${unknown.join(", ")}, which the browser tests don't know. In ` +
        "apps/web/tests/web-servers.ts, add a vendor key to apiVars as an empty string, so that " +
        "no test makes a paid call, and anything the tests need from the file to varsFromEnvFile.",
    );
  }
}

function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

function varFlags(vars: Readonly<Record<string, string>>): string[] {
  return Object.entries(vars).map(([key, value]) => `--var ${shellQuoted(`${key}:${value}`)}`);
}

function wranglerDev(workspace: string): string {
  return `cd ../${workspace} && node ../web/tests/support/wrangler-dev.ts`;
}

const stateWorkerCommand = [
  wranglerDev("state-worker"),
  "--persist-to ../../.wrangler/state",
  `--port ${stateWorkerPort}`,
  `--inspector-port ${stateWorkerInspectorPort}`,
].join(" ");

const apiCommand = [
  wranglerDev("api"),
  "--env-file .env",
  "--persist-to ../../.wrangler/state",
  `--port ${apiPort}`,
  `--inspector-port ${apiInspectorPort}`,
  ...varFlags(apiVars),
].join(" ");

const fakeAdaptlyPostCommand = [
  "cd ../api && node --import tsx tests/helpers/fake-adaptlypost-server.ts",
  `--port ${fakeAdaptlyPostPort}`,
  `--api-key ${adaptlyPostApiKey}`,
  `--webhook-secret ${adaptlyPostWebhookSecret}`,
  `--webhook-url ${apiBaseUrl}/api/webhooks/adaptlypost`,
].join(" ");

const fakeInboxkitCommand = [
  "cd ../api && node --import tsx tests/helpers/fake-inboxkit-server.ts",
  `--port ${fakeInboxkitPort}`,
  `--api-key ${inboxkitApiKey}`,
  `--workspace-id ${inboxkitWorkspaceId}`,
].join(" ");

const fakeUnipileCommand = [
  "cd ../api && node --import tsx tests/helpers/fake-unipile-server.ts",
  `--port ${fakeUnipilePort}`,
  `--api-key ${unipileApiKey}`,
  `--webhook-secret ${unipileWebhookSecret}`,
  `--webhook-url ${apiBaseUrl}/api/webhooks/unipile`,
].join(" ");

export function webServers(): WebServers {
  assertNoUnknownApiVars();

  return [
    {
      command: stateWorkerCommand,
      wait: { stdout: /Ready on https?:\/\// },
      timeout: time.TWO_MINUTES,
      gracefulShutdown: { signal: "SIGINT", timeout: time.FIVE_SECONDS },
    },
    {
      command: apiCommand,
      url: `${apiBaseUrl}/api/ready`,
      reuseExistingServer: false,
      timeout: time.TWO_MINUTES,
      gracefulShutdown: { signal: "SIGINT", timeout: time.FIVE_SECONDS },
    },
    {
      command: fakeAdaptlyPostCommand,
      url: `${fakeAdaptlyPostOrigin}/ready`,
      reuseExistingServer: false,
      timeout: time.ONE_MINUTE,
    },
    {
      command: fakeInboxkitCommand,
      url: `${fakeInboxkitOrigin}/ready`,
      reuseExistingServer: false,
      timeout: time.ONE_MINUTE,
    },
    {
      command: fakeUnipileCommand,
      url: `${fakeUnipileOrigin}/ready`,
      reuseExistingServer: false,
      timeout: time.ONE_MINUTE,
    },
    {
      command: "rm -rf .next/server/route-cache && bun run start",
      url: `${webOrigin}/api/ready`,
      reuseExistingServer: false,
      timeout: time.TWO_MINUTES,
      env: {
        NEXT_PUBLIC_API_URL: apiBaseUrl,
        NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: "",
        PORT: String(webPort),
      },
    },
  ];
}
