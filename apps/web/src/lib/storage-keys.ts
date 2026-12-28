export const storageKeys = {
  betaEndClosed: "huglead_beta_end_closed_v1",
  betaWelcomeClosed: "huglead_beta_welcome_closed_v1",
  changelogDismissed: "huglead_changelog_dismissed_v1",
  forgotPasswordEmail: "huglead_forgot_password_email",
  livingRangeStill: "huglead_living_range_still_v1",
  posthogConsent: "huglead_posthog_consent",
  sidebarCollapsed: "huglead_sidebar_collapsed_v1",
  signedIn: "huglead_signed_in_v1",
  staleBuildReloaded: "huglead_chunk_error_reloaded_v1",
  theme: "huglead_theme_v1",
} as const;

export type StorageKey = string;

export function organizationPlanActivationPendingKey(organizationId: string): StorageKey {
  return `huglead_organization_plan_activation_pending_v1_${organizationId}`;
}
