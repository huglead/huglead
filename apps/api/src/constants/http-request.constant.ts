export const httpRequest = {
  BODY_LIMIT_BYTES: 256 * 1024,
  SEQUENCE_STEPS_LIMIT_BYTES: 512 * 1024,
  SEQUENCE_STEPS_PATH: "/api/organizations/:organizationId/campaigns/:campaignId/sequence/steps",
  UNIPILE_WEBHOOK_LIMIT_BYTES: 5 * 1024 * 1024,
  UNIPILE_WEBHOOK_PATH: "/api/webhooks/unipile",
  REQUEST_ID_HEADER: "X-Request-Id",
  ROBOTS_PATH: "/robots.txt",
} as const;
