export const onboardingSteps = [
  "website",
  "profile",
  "accounts",
  "goals",
  "customer",
  "titles",
  "companies",
  "exclusions",
  "signals",
  "keywords",
  "competitors",
  "review",
  "leads",
  "address",
  "payment",
] as const;

export type OnboardingStep = (typeof onboardingSteps)[number];

export type SignupStep = "choice" | "email" | "profile" | "review" | "success";

export const routes = {
  account: "/account",
  accountApproveEmail: "/account/approve-email",
  changelog: "/changelog",
  connect: "/connect",
  dashboard: "/dashboard",
  forgotPassword: "/forgot-password",
  home: "/",
  homeOld: "/home-old",
  homeWebsite: "/#website",
  invite: (token: string) => `/invite/${token}`,
  login: "/login",
  loginLinkSent: "/login-link-sent",
  oauthConsent: "/oauth/consent",
  oauthError: "/oauth/error",
  oauthSignIn: "/oauth/sign-in",
  onboarding: "/onboarding",
  onboardingNewOrganization: "/onboarding?new=true",
  onboardingOrganization: (organizationId: string) =>
    `/onboarding?organization=${encodeURIComponent(organizationId)}`,
  onboardingPayment: (organizationId: string) =>
    `/onboarding?organization=${encodeURIComponent(organizationId)}&step=payment`,
  pricing: "/pricing",
  privacy: "/privacy",
  refunds: "/refunds",
  resetPassword: "/reset-password",
  setupGuide: "/setup.md",
  signup: "/signup",
  sitemapXml: "/sitemap.xml",
  organizationAccounts: (organizationSlug: string) => `/${organizationSlug}/settings/accounts`,
  organizationBilling: (organizationSlug: string) => `/${organizationSlug}/settings/billing`,
  organizationCampaigns: (organizationSlug: string) => `/${organizationSlug}/settings/campaigns`,
  organizationCompetitors: (organizationSlug: string) =>
    `/${organizationSlug}/settings/competitors`,
  organizationDomains: (organizationSlug: string) => `/${organizationSlug}/settings/domains`,
  organizationFreeContent: (organizationSlug: string) => `/${organizationSlug}/free-content`,
  organizationGoals: (organizationSlug: string) => `/${organizationSlug}/settings/goals`,
  organizationHome: (organizationSlug: string) => `/${organizationSlug}`,
  organizationKeywords: (organizationSlug: string) => `/${organizationSlug}/settings/keywords`,
  organizationMcp: (organizationSlug: string) => `/${organizationSlug}/settings/mcp`,
  organizationMembers: (organizationSlug: string) => `/${organizationSlug}/settings/members`,
  organizationMessages: (organizationSlug: string) => `/${organizationSlug}/settings/messages`,
  organizationNews: (organizationSlug: string) => `/${organizationSlug}/news`,
  organizationPath: (organizationSlug: string, segments: readonly string[]) =>
    segments.length === 0 ? `/${organizationSlug}` : `/${organizationSlug}/${segments.join("/")}`,
  organizationProfile: (organizationSlug: string) => `/${organizationSlug}/settings/profile`,
  organizationSending: (organizationSlug: string) => `/${organizationSlug}/settings/sending`,
  organizationSequence: (organizationSlug: string) => `/${organizationSlug}/settings/sequence`,
  organizationSettings: (organizationSlug: string) => `/${organizationSlug}/settings`,
  organizationSignals: (organizationSlug: string) => `/${organizationSlug}/settings/signals`,
  organizationTargeting: (organizationSlug: string) => `/${organizationSlug}/settings/targeting`,
  terms: "/terms",
} as const;

export const accountQueryParams = {
  EMAIL_CHANGED: "email-changed",
  EMAIL_CHANGED_VALUE: "1",
} as const;

export const campaignQueryParams = {
  CAMPAIGN: "campaign",
  LEAD: "lead",
} as const;

export const authQueryParams = {
  RETURN_PATH: "next",
  WEBSITE: "website",
} as const;
