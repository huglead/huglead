export const queryKeys = {
  billing: (organizationId: string) => ["organizations", organizationId, "billing"] as const,
  companyDetails: (organizationId: string, company: Readonly<Record<string, string>>) =>
    ["organizations", organizationId, "company-details", company] as const,
  companyLogo: (organizationId: string, company: Readonly<Record<string, string>>) =>
    ["organizations", organizationId, "company-logo", company] as const,
  companySearch: (organizationId: string, query: string) =>
    ["organizations", organizationId, "companies", query] as const,
  connectedAccounts: () => ["account", "connected-accounts"] as const,
  connectedApps: () => ["account", "connected-apps"] as const,
  invitePreview: (token: string) => ["invites", token, "preview"] as const,
  keywordsWithoutRoom: (organizationId: string, campaignId: string, keywords: readonly string[]) =>
    ["organizations", organizationId, "keywords-without-room", campaignId, keywords] as const,
  lead: (organizationId: string, leadId: string) =>
    ["organizations", organizationId, "leads", "details", leadId] as const,
  leadConversation: (organizationId: string, leadId: string) =>
    ["organizations", organizationId, "leads", "conversation", leadId] as const,
  leadDetails: (organizationId: string) =>
    ["organizations", organizationId, "leads", "details"] as const,
  leadList: (organizationId: string, view: Readonly<Record<string, string>>) =>
    ["organizations", organizationId, "leads", "list", view] as const,
  leadLinkedin: (organizationId: string, leadId: string, address: string | null) =>
    ["organizations", organizationId, "leads", "linkedin", leadId, address] as const,
  leadLists: (organizationId: string) =>
    ["organizations", organizationId, "leads", "list"] as const,
  leadPreview: (organizationId: string) =>
    ["organizations", organizationId, "leads", "list", "preview"] as const,
  leadUsage: (organizationId: string) =>
    ["organizations", organizationId, "leads", "usage"] as const,
  leadsWaiting: (organizationId: string) =>
    ["organizations", organizationId, "leads", "waiting"] as const,
  messagePreview: (
    organizationId: string,
    campaignId: string,
    subject: string | null,
    text: string,
    leadId: string | null,
  ) =>
    [
      "organizations",
      organizationId,
      "messages",
      campaignId,
      "preview",
      subject,
      text,
      leadId,
    ] as const,
  messageStyle: (organizationId: string, campaignId: string) =>
    ["organizations", organizationId, "messages", campaignId, "style"] as const,
  oauthClient: (clientId: string) => ["oauth-client", clientId] as const,
  organizationsRoot: () => ["organizations"] as const,
  organizationCampaigns: (organizationId: string) =>
    ["organizations", organizationId, "campaigns"] as const,
  organizationContent: (organizationId: string) =>
    ["organizations", organizationId, "content"] as const,
  organizationContentPost: (organizationId: string, postId: string) =>
    ["organizations", organizationId, "content-posts", postId] as const,
  organizationContentPosts: (organizationId: string) =>
    ["organizations", organizationId, "content-posts"] as const,
  organizationDomains: (organizationId: string) =>
    ["organizations", organizationId, "domains"] as const,
  organizationDomainSuggestions: (organizationId: string) =>
    ["organizations", organizationId, "domain-suggestions"] as const,
  organizationLast: (userId: string) => ["organizations", userId, "last"] as const,
  organizationMembers: (organizationId: string) =>
    ["organizations", organizationId, "members"] as const,
  organizationNews: (organizationId: string) => ["organizations", organizationId, "news"] as const,
  organizationPlan: (organizationId: string) =>
    ["organizations", organizationId, "subscription"] as const,
  organizationProduct: (organizationId: string) =>
    ["organizations", organizationId, "product"] as const,
  organizationSending: (organizationId: string) =>
    ["organizations", organizationId, "sending"] as const,
  organizationSequence: (organizationId: string, campaignId: string) =>
    ["organizations", organizationId, "sequence", campaignId] as const,
  organizationSequenceLead: (organizationId: string, campaignId: string, leadId: string) =>
    ["organizations", organizationId, "sequence", campaignId, "leads", leadId] as const,
  organizationSequencePeople: (organizationId: string, campaignId: string, place: string) =>
    ["organizations", organizationId, "sequence", campaignId, "people", place] as const,
  organizationSequences: (organizationId: string) =>
    ["organizations", organizationId, "sequences"] as const,
  organizations: (userId: string) => ["organizations", userId] as const,
  organizationSlugAvailable: (slug: string, excludeOrganizationId: string | null) =>
    ["organizations", "slug-available", slug, excludeOrganizationId] as const,
  visitorSession: () => ["visitor-session"] as const,
  xAccountsNotFound: (organizationId: string) =>
    ["organizations", organizationId, "x-accounts-not-found"] as const,
} as const;
