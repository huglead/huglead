import type { ToolName } from "./tool-workspace.js";

const ORGANIZATION_PATH = "/api/organizations/{organizationId}";

export type Role = "admin" | "member" | "owner";

export const leastWebRoles: Readonly<Record<string, Role>> = {
  [`DELETE ${ORGANIZATION_PATH}`]: "owner",
  [`DELETE ${ORGANIZATION_PATH}/content/accounts/{accountId}`]: "member",
  [`DELETE ${ORGANIZATION_PATH}/content/posts/{postId}`]: "member",
  [`DELETE ${ORGANIZATION_PATH}/invites/{inviteId}`]: "admin",
  [`DELETE ${ORGANIZATION_PATH}/leads/{leadId}/contact-lookup`]: "member",
  [`DELETE ${ORGANIZATION_PATH}/leads/{leadId}/rejection`]: "member",
  [`DELETE ${ORGANIZATION_PATH}/leads/{leadId}/sent`]: "member",
  [`DELETE ${ORGANIZATION_PATH}/logo`]: "admin",
  [`DELETE ${ORGANIZATION_PATH}/members/{userId}`]: "admin",
  [`DELETE ${ORGANIZATION_PATH}/sending/connections/{connectionId}`]: "member",
  [`DELETE ${ORGANIZATION_PATH}/subscription`]: "owner",
  [`DELETE ${ORGANIZATION_PATH}/subscription/pending`]: "owner",
  [`GET ${ORGANIZATION_PATH}/billing`]: "admin",
  [`GET ${ORGANIZATION_PATH}/campaigns`]: "member",
  [`GET ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence`]: "member",
  [`GET ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/leads/{leadId}`]: "member",
  [`GET ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/people`]: "member",
  [`GET ${ORGANIZATION_PATH}/companies`]: "admin",
  [`GET ${ORGANIZATION_PATH}/companies/details`]: "admin",
  [`GET ${ORGANIZATION_PATH}/companies/logo`]: "admin",
  [`GET ${ORGANIZATION_PATH}/content`]: "member",
  [`GET ${ORGANIZATION_PATH}/content/news`]: "member",
  [`GET ${ORGANIZATION_PATH}/content/posts`]: "member",
  [`GET ${ORGANIZATION_PATH}/content/posts/{postId}`]: "member",
  [`GET ${ORGANIZATION_PATH}/domains`]: "member",
  [`GET ${ORGANIZATION_PATH}/domains/search`]: "admin",
  [`GET ${ORGANIZATION_PATH}/lead-usage`]: "member",
  [`GET ${ORGANIZATION_PATH}/leads`]: "member",
  [`GET ${ORGANIZATION_PATH}/leads/count`]: "member",
  [`GET ${ORGANIZATION_PATH}/leads/{leadId}`]: "member",
  [`GET ${ORGANIZATION_PATH}/leads/{leadId}/conversation`]: "member",
  [`GET ${ORGANIZATION_PATH}/leads/{leadId}/linkedin`]: "member",
  [`GET ${ORGANIZATION_PATH}/members`]: "member",
  [`GET ${ORGANIZATION_PATH}/messages`]: "member",
  [`GET ${ORGANIZATION_PATH}/preview`]: "owner",
  [`GET ${ORGANIZATION_PATH}/product`]: "member",
  [`GET ${ORGANIZATION_PATH}/product/keywords-without-room`]: "member",
  [`GET ${ORGANIZATION_PATH}/product/x-accounts-not-found`]: "member",
  [`GET ${ORGANIZATION_PATH}/sending`]: "member",
  [`GET ${ORGANIZATION_PATH}/sequences`]: "member",
  [`GET ${ORGANIZATION_PATH}/subscription`]: "admin",
  [`PATCH ${ORGANIZATION_PATH}`]: "admin",
  [`PATCH ${ORGANIZATION_PATH}/campaigns/{campaignId}`]: "admin",
  [`PATCH ${ORGANIZATION_PATH}/content`]: "member",
  [`PATCH ${ORGANIZATION_PATH}/content/posts/{postId}`]: "member",
  [`PATCH ${ORGANIZATION_PATH}/content/posts/{postId}/versions/{network}`]: "member",
  [`PATCH ${ORGANIZATION_PATH}/leads/{leadId}/contact`]: "member",
  [`PATCH ${ORGANIZATION_PATH}/members/{userId}`]: "admin",
  [`PATCH ${ORGANIZATION_PATH}/product`]: "admin",
  [`POST ${ORGANIZATION_PATH}/beta`]: "owner",
  [`POST ${ORGANIZATION_PATH}/campaigns`]: "admin",
  [`POST ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence`]: "admin",
  [`POST ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/done`]: "admin",
  [`POST ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/edit`]: "admin",
  [`POST ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/redo`]: "admin",
  [`POST ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/start`]: "admin",
  [`POST ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/undo`]: "admin",
  [`POST ${ORGANIZATION_PATH}/content/accounts`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/accounts/confirm`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/accounts/{accountId}/restore`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/posts`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/posts/{postId}/publish`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/posts/{postId}/restore`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/posts/{postId}/schedule`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/posts/{postId}/unschedule`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/posts/{postId}/versions/{network}/send`]: "member",
  [`POST ${ORGANIZATION_PATH}/content/posts/{postId}/versions/{network}/write`]: "member",
  [`POST ${ORGANIZATION_PATH}/domains`]: "admin",
  [`POST ${ORGANIZATION_PATH}/domains/company-check`]: "admin",
  [`POST ${ORGANIZATION_PATH}/invites`]: "admin",
  [`POST ${ORGANIZATION_PATH}/invites/{inviteId}/resend`]: "admin",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/connection-request`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/contact-lookup`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/conversation/answers`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/conversation/answers/mark-sent`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/messages/direct/send`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/messages/email/send`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/messages/reply/send`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/messages/{channel}/check`]: "member",
  [`POST ${ORGANIZATION_PATH}/leads/{leadId}/opened`]: "member",
  [`POST ${ORGANIZATION_PATH}/leave`]: "member",
  [`POST ${ORGANIZATION_PATH}/logo`]: "admin",
  [`POST ${ORGANIZATION_PATH}/logo/presign`]: "admin",
  [`POST ${ORGANIZATION_PATH}/messages/preview`]: "admin",
  [`POST ${ORGANIZATION_PATH}/preview`]: "owner",
  [`POST ${ORGANIZATION_PATH}/product/analysis`]: "owner",
  [`POST ${ORGANIZATION_PATH}/product/customer`]: "owner",
  [`POST ${ORGANIZATION_PATH}/product/keyword-suggestions`]: "admin",
  [`POST ${ORGANIZATION_PATH}/product/manual`]: "owner",
  [`POST ${ORGANIZATION_PATH}/product/profile-draft`]: "admin",
  [`POST ${ORGANIZATION_PATH}/product/setup-retry`]: "admin",
  [`POST ${ORGANIZATION_PATH}/product/targeting-draft`]: "admin",
  [`POST ${ORGANIZATION_PATH}/seen`]: "member",
  [`POST ${ORGANIZATION_PATH}/sending/connections`]: "member",
  [`POST ${ORGANIZATION_PATH}/sending/connections/confirm`]: "member",
  [`POST ${ORGANIZATION_PATH}/subscription/checkout`]: "owner",
  [`POST ${ORGANIZATION_PATH}/subscription/payment-method`]: "owner",
  [`PUT ${ORGANIZATION_PATH}/billing/address`]: "admin",
  [`PUT ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/status`]: "admin",
  [`PUT ${ORGANIZATION_PATH}/campaigns/{campaignId}/sequence/steps`]: "admin",
  [`PUT ${ORGANIZATION_PATH}/campaigns/{campaignId}/status`]: "admin",
  [`PUT ${ORGANIZATION_PATH}/leads/{leadId}/rejection`]: "member",
  [`PUT ${ORGANIZATION_PATH}/leads/{leadId}/sent`]: "member",
  [`PUT ${ORGANIZATION_PATH}/leads/{leadId}/sequence`]: "member",
  [`PUT ${ORGANIZATION_PATH}/leads/{leadId}/status`]: "member",
  [`PUT ${ORGANIZATION_PATH}/messages`]: "admin",
  [`PUT ${ORGANIZATION_PATH}/onboarding-step`]: "owner",
};

const PRODUCT = `${ORGANIZATION_PATH}/product`;
const LEADS = `${ORGANIZATION_PATH}/leads`;

export const webCounterparts = {
  get_started: [`GET ${PRODUCT}`, `GET ${LEADS}/count`],
  manage_billing: [`GET ${ORGANIZATION_PATH}/billing`, `GET ${ORGANIZATION_PATH}/subscription`],
  set_product: [`PATCH ${PRODUCT}`],
  get_product: [`GET ${PRODUCT}`],
  update_product: [`PATCH ${PRODUCT}`],
  confirm_setup: [],
  update_tracking: [`PATCH ${PRODUCT}`],
  create_campaign: [`POST ${ORGANIZATION_PATH}/campaigns`],
  update_campaign: [
    `PATCH ${ORGANIZATION_PATH}/campaigns/{campaignId}`,
    `PUT ${ORGANIZATION_PATH}/campaigns/{campaignId}/status`,
  ],
  list_leads: [`GET ${LEADS}`],
  get_lead: [`GET ${LEADS}/{leadId}`, `POST ${LEADS}/{leadId}/opened`],
  get_templates: [`GET ${ORGANIZATION_PATH}/messages`],
  update_template: [`PUT ${ORGANIZATION_PATH}/messages`],
  record_outcomes: [
    `PUT ${LEADS}/{leadId}/sent`,
    `PUT ${LEADS}/{leadId}/rejection`,
    `PUT ${LEADS}/{leadId}/status`,
  ],
  get_report: [`GET ${LEADS}`],
  get_playbook: [],
} as const satisfies Record<ToolName, readonly string[]>;

const roles: readonly Role[] = ["member", "admin", "owner"];

function leastWebRoleOf(route: string): Role {
  const role = leastWebRoles[route];

  if (role === undefined) {
    throw new Error(`The website has no route ${route}`);
  }

  return role;
}

export function mayDoOnTheWeb(tool: string, role: Role): boolean {
  const counterparts = new Map<string, readonly string[]>(Object.entries(webCounterparts));

  return (counterparts.get(tool) ?? []).every(
    (route) => roles.indexOf(role) >= roles.indexOf(leastWebRoleOf(route)),
  );
}
