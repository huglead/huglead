import { deleteContentOf } from "../engine/news/cleanup.js";
import { deleteRemovedInBackground } from "../engine/sending/removed-accounts.js";
import { pauseAbandoned } from "../engine/sequences/pause-abandoned.js";
import { paddleProvider } from "../lib/payments/paddle-provider.js";
import { AdaptlyPostWebhookService } from "./adaptlypost-webhook.service.js";
import { CampaignService } from "./campaign.service.js";
import { CompanySearchService } from "./company-search.service.js";
import { ContentAccountService } from "./content-account.service.js";
import { ContentPostService } from "./content-post.service.js";
import { ContentPostingService } from "./content-posting.service.js";
import { ContentService } from "./content.service.js";
import { DeletedOrganizationService } from "./deleted-organization.service.js";
import { DomainService } from "./domain.service.js";
import { emailService } from "./email.service.js";
import { KeywordIdeasService } from "./keyword-ideas.service.js";
import { LeadMessageService } from "./lead-message.service.js";
import { LeadPreviewService } from "./lead-preview.service.js";
import { LeadService } from "./lead.service.js";
import { MessageStyleService } from "./message-style.service.js";
import { OrganizationBillingService } from "./organization-billing.service.js";
import { OrganizationLogoService } from "./organization-logo.service.js";
import { OrganizationPlanBillingService } from "./organization-plan-billing.service.js";
import { organizationPlanService } from "./organization-plan.service.js";
import { OrganizationRosterService } from "./organization-roster.service.js";
import { OrganizationSubscriptionSyncService } from "./organization-subscription-sync.service.js";
import { OrganizationService } from "./organization.service.js";
import { PaddleAccountService } from "./paddle-account.service.js";
import { PaddleWebhookService } from "./paddle-webhook.service.js";
import { PreviewService } from "./preview.service.js";
import { ProductDraftService } from "./product-draft.service.js";
import { ProductService } from "./product.service.js";
import { SendingService } from "./sending.service.js";
import { SequencePeopleService } from "./sequence-people.service.js";
import { SequenceService } from "./sequence.service.js";
import { storageService } from "./storage.service.js";
import { UnipileWebhookService } from "./unipile-webhook.service.js";

async function resumePaidWork(organizationId: string): Promise<void> {
  const { resumePaidWork: resume } = await import("../engine/preview/resume-paid-work.js");
  await resume(organizationId);
}

export const adaptlyPostWebhookService = new AdaptlyPostWebhookService();
export const campaignService = new CampaignService({
  draftTargets: async (product) =>
    (await import("../engine/profile/write-customer.js")).draftTargets(product),
  draftWords: async (product) =>
    (await import("../engine/profile/write-customer.js")).draftWords(product),
});
export const companySearchService = new CompanySearchService({
  lookUpCompanyDetails: async (company, productId) =>
    (await import("../engine/profile/competitors.js")).lookUpCompanyDetails(company, productId),
  lookUpCompanyLogo: async (company, productId) =>
    (await import("../engine/profile/company-logo.js")).lookUpCompanyLogo(company, productId),
  searchCompanies: async (query, productId) =>
    (await import("../engine/profile/company-search.js")).searchCompanies(query, productId),
});
export const contentAccountService = new ContentAccountService();
export const contentPostService = new ContentPostService();
export const contentPostingService = new ContentPostingService();
export const contentService = new ContentService();
export const domainService = new DomainService();
export const keywordIdeasService = new KeywordIdeasService({
  writeKeywordIdeas: async (product) =>
    (await import("../engine/profile/write-customer.js")).writeKeywordIdeas(product),
});
export const productDraftService = new ProductDraftService({
  draftProfile: async (product) =>
    (await import("../engine/profile/draft-profile.js")).draftProfile(product),
  draftTargets: async (product) =>
    (await import("../engine/profile/write-customer.js")).draftTargets(product),
});
export const leadPreviewService = new LeadPreviewService();
export const leadService = new LeadService();
export const leadMessageService = new LeadMessageService();
export const messageStyleService = new MessageStyleService();
export const previewService = new PreviewService({ resumePaidWork });
export const organizationBillingService = new OrganizationBillingService();
export const organizationLogoService = new OrganizationLogoService(storageService);
export const deletedOrganizationService = new DeletedOrganizationService({
  deleteContent: deleteContentOf,
  organizationLogo: organizationLogoService,
  paddle: paddleProvider,
});
export const organizationService = new OrganizationService({
  deleteSendingAccounts: deleteRemovedInBackground,
  finishDeletion: (organizationId) => deletedOrganizationService.finish(organizationId),
  pauseAbandonedSequences: pauseAbandoned,
});
export const productService = new ProductService({
  nameOrganizationAfter: (organizationId, companyName) =>
    organizationService.nameAfterCompany(organizationId, companyName),
});
export const sendingService = new SendingService();
export const sequencePeopleService = new SequencePeopleService();
export const sequenceService = new SequenceService();
export const unipileWebhookService = new UnipileWebhookService();
const paddleAccountService = new PaddleAccountService(paddleProvider);

const organizationSubscriptionSyncService = new OrganizationSubscriptionSyncService({
  paddle: paddleProvider,
  resumePaidWork,
});

export const organizationPlanBillingService = new OrganizationPlanBillingService({
  paddle: paddleProvider,
  paddleAccount: paddleAccountService,
  cancelOrganizationSubscription: (input) =>
    organizationSubscriptionSyncService.applyCancellation(input),
});

export const paddleWebhookService = new PaddleWebhookService({
  verifyWebhook: (rawBody, secret, signature) =>
    paddleProvider.verifyAndParseWebhook(rawBody, secret, signature),
  applyOrganizationSubscription: (input) => organizationSubscriptionSyncService.apply(input),
  cancelOrganizationSubscription: (input) =>
    organizationSubscriptionSyncService.applyCancellation(input),
});

export const organizationRosterService = new OrganizationRosterService({
  deleteSendingAccounts: deleteRemovedInBackground,
  pauseAbandonedSequences: pauseAbandoned,
  sendInviteEmail: (params) => emailService.sendOrganizationInvite(params),
});

export { organizationPlanService };
