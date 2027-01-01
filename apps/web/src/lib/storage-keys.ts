export const storageKeys = {
  answerDraft: "huglead_answer_draft_v1",
  betaEndClosed: "huglead_beta_end_closed_v1",
  betaWelcomeClosed: "huglead_beta_welcome_closed_v1",
  changelogDismissed: "huglead_changelog_dismissed_v1",
  forgotPasswordEmail: "huglead_forgot_password_email",
  landingWebsite: "huglead_landing_website_v1",
  livingRangeStill: "huglead_living_range_still_v1",
  posthogConsent: "huglead_posthog_consent",
  sidebarCollapsed: "huglead_sidebar_collapsed_v1",
  signedIn: "huglead_signed_in_v1",
  staleBuildReloaded: "huglead_chunk_error_reloaded_v1",
  startLogin: "huglead_start_login_v1",
  theme: "huglead_theme_v1",
} as const;

export type StorageKey = string;

const ANSWER_DRAFT_PREFIX = `${storageKeys.answerDraft}_`;

interface AnswerDraftPlace {
  channel: string;
  leadId: string;
  organizationId: string;
  userId: string;
}

export function answerDraftKey({
  channel,
  leadId,
  organizationId,
  userId,
}: AnswerDraftPlace): StorageKey {
  return `${ANSWER_DRAFT_PREFIX}${[userId, organizationId, leadId, channel].join("_")}`;
}

export function isAnswerDraftKey(key: StorageKey): boolean {
  return key.startsWith(ANSWER_DRAFT_PREFIX);
}

export function organizationPlanActivationPendingKey(organizationId: string): StorageKey {
  return `huglead_organization_plan_activation_pending_v1_${organizationId}`;
}
