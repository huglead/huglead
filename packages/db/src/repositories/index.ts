import type { Prisma } from "@prisma/client";
import { AccountRepository } from "./account.repository.js";
import { BillingAddressRepository } from "./billing-address.repository.js";
import { CampaignSequenceRepository } from "./campaign-sequence.repository.js";
import { CampaignRepository } from "./campaign.repository.js";
import { CompanyCheckRepository } from "./company-check.repository.js";
import { CompanyRepository } from "./company.repository.js";
import { CompetitorEmployeeRepository } from "./competitor-employee.repository.js";
import { ContentAccountRepository } from "./content-account.repository.js";
import { ContentOldPostRepository } from "./content-old-post.repository.js";
import { ContentPostRepository } from "./content-post.repository.js";
import { ContentSettingsRepository } from "./content-settings.repository.js";
import { ContentVersionRepository } from "./content-version.repository.js";
import { DomainRepository } from "./domain.repository.js";
import { EngineAccessRepository } from "./engine-access.repository.js";
import { LeadConnectionRepository } from "./lead-connection.repository.js";
import { LeadEventRepository } from "./lead-event.repository.js";
import { LeadMessageRepository } from "./lead-message.repository.js";
import { LeadReportRepository } from "./lead-report.repository.js";
import { LeadStepRepository } from "./lead-step.repository.js";
import { LeadRepository } from "./lead.repository.js";
import { MessageTemplateRepository } from "./message-template.repository.js";
import { NewsStoryRepository } from "./news-story.repository.js";
import { OauthClientRepository } from "./oauth-client.repository.js";
import { OauthConsentRepository } from "./oauth-consent.repository.js";
import { OrganizationInviteRepository } from "./organization-invite.repository.js";
import { OrganizationMemberRepository } from "./organization-member.repository.js";
import { OrganizationSubscriptionRepository } from "./organization-subscription.repository.js";
import { OrganizationRepository } from "./organization.repository.js";
import { PaddleAddressRepository } from "./paddle-address.repository.js";
import { PersonRemovalRepository } from "./person-removal.repository.js";
import { PersonRepository } from "./person.repository.js";
import { ProductQueryRepository } from "./product-query.repository.js";
import { ProductRepository } from "./product.repository.js";
import { ProviderHealthRepository } from "./provider-health.repository.js";
import { ProviderUsageRepository } from "./provider-usage.repository.js";
import { RemovedPersonRepository } from "./removed-person.repository.js";
import { SendingAccountRepository } from "./sending-account.repository.js";
import { SequenceChangeRepository } from "./sequence-change.repository.js";
import { SequenceLeadRepository } from "./sequence-lead.repository.js";
import { SequencePeopleRepository } from "./sequence-people.repository.js";
import { SequenceRemovalRepository } from "./sequence-removal.repository.js";
import { SignalGradeRepository } from "./signal-grade.repository.js";
import { SignalQueryRepository } from "./signal-query.repository.js";
import { SignalRepository } from "./signal.repository.js";
import { SystemRepository } from "./system.repository.js";
import { UserRepository } from "./user.repository.js";

export function createRepositories(client: Prisma.TransactionClient) {
  return {
    account: new AccountRepository(client),
    billingAddress: new BillingAddressRepository(client),
    campaign: new CampaignRepository(client),
    campaignSequence: new CampaignSequenceRepository(client),
    company: new CompanyRepository(client),
    companyCheck: new CompanyCheckRepository(client),
    competitorEmployee: new CompetitorEmployeeRepository(client),
    contentAccount: new ContentAccountRepository(client),
    contentOldPost: new ContentOldPostRepository(client),
    contentPost: new ContentPostRepository(client),
    contentSettings: new ContentSettingsRepository(client),
    contentVersion: new ContentVersionRepository(client),
    domain: new DomainRepository(client),
    engineAccess: new EngineAccessRepository(client),
    lead: new LeadRepository(client),
    leadConnection: new LeadConnectionRepository(client),
    leadEvent: new LeadEventRepository(client),
    leadMessage: new LeadMessageRepository(client),
    leadReport: new LeadReportRepository(client),
    leadStep: new LeadStepRepository(client),
    messageTemplate: new MessageTemplateRepository(client),
    newsStory: new NewsStoryRepository(client),
    oauthClient: new OauthClientRepository(client),
    oauthConsent: new OauthConsentRepository(client),
    paddleAddress: new PaddleAddressRepository(client),
    person: new PersonRepository(client),
    personRemoval: new PersonRemovalRepository(client),
    product: new ProductRepository(client),
    productQuery: new ProductQueryRepository(client),
    providerHealth: new ProviderHealthRepository(client),
    providerUsage: new ProviderUsageRepository(client),
    removedPerson: new RemovedPersonRepository(client),
    sendingAccount: new SendingAccountRepository(client),
    sequenceChange: new SequenceChangeRepository(client),
    sequenceLead: new SequenceLeadRepository(client),
    sequencePeople: new SequencePeopleRepository(client),
    sequenceRemoval: new SequenceRemovalRepository(client),
    signal: new SignalRepository(client),
    signalGrade: new SignalGradeRepository(client),
    signalQuery: new SignalQueryRepository(client),
    system: new SystemRepository(client),
    organization: new OrganizationRepository(client),
    organizationInvite: new OrganizationInviteRepository(client),
    organizationMember: new OrganizationMemberRepository(client),
    organizationSubscription: new OrganizationSubscriptionRepository(client),
    user: new UserRepository(client),
  };
}

export { AccountRepository } from "./account.repository.js";
export { BillingAddressRepository, type BillingAddress } from "./billing-address.repository.js";
export {
  CampaignSequenceRepository,
  type CampaignSequence,
  type RunningSequence,
  type SequenceOutline,
} from "./campaign-sequence.repository.js";
export {
  CampaignRepository,
  productOfCampaign,
  type Campaign,
  type CampaignChanges,
  type CampaignProduct,
  type CampaignRoom,
  type CampaignSettings,
  type CampaignUpdate,
  type NewCampaign,
} from "./campaign.repository.js";
export { CompanyCheckRepository, type CompanyCheck } from "./company-check.repository.js";
export {
  CompanyRepository,
  type BrandCheck,
  type CompanyBrand,
  type CompanyFacts,
  type CompanyIdentity,
  type CompanyKeys,
} from "./company.repository.js";
export {
  CompetitorEmployeeRepository,
  type CompetitorEmployeeData,
  type StoredEmployee,
} from "./competitor-employee.repository.js";
export {
  ContentAccountRepository,
  type ContentAccount,
  type ContentAccountFacts,
  type ContentAccountOfOrganization,
  type ContentAccountOwner,
  type ContentAccountPlace,
  type ContentClaim,
  type HeldContentAccount,
  type ReturnedContentAccount,
} from "./content-account.repository.js";
export {
  ContentOldPostRepository,
  type ContentOldPostWithNetwork,
} from "./content-old-post.repository.js";
export {
  ContentPostRepository,
  type ContentOutlineInput,
  type ContentPost,
  type ContentPostOutline,
  type ContentPostPlace,
  type ContentPostWithStory,
  type DueContentPost,
} from "./content-post.repository.js";
export {
  ContentSettingsRepository,
  type ContentSettings,
  type NewsRequest,
} from "./content-settings.repository.js";
export {
  ContentVersionRepository,
  type ContentPosted,
  type ContentSendChange,
  type ContentVersion,
  type ContentVersionPlace,
  type ContentVersionWithPost,
  type ContentWritingRun,
  type HeldContentVersion,
  type StartSendingInput,
} from "./content-version.repository.js";
export { DomainRepository, type Domain } from "./domain.repository.js";
export { EngineAccessRepository, type ProductAccess } from "./engine-access.repository.js";
export {
  LeadConnectionRepository,
  type ConnectionRead,
  type LeadConnection,
} from "./lead-connection.repository.js";
export { LeadEventRepository } from "./lead-event.repository.js";
export {
  LeadMessageRepository,
  type AccountIdentity,
  type AnswerableMessage,
  type AnswerSearch,
  type FoundPress,
  type LeadMessage,
  type LostPress,
  type NewAnswer,
  type NewPress,
  type OutgoingMessage,
  type PressedMessage,
  type PressesBefore,
  type ProviderIds,
  type SentFacts,
} from "./lead-message.repository.js";
export {
  LeadReportRepository,
  type LeadOutcomeCounts,
  type SentMessage,
} from "./lead-report.repository.js";
export {
  LeadStepRepository,
  type AcceptedInvitations,
  type ChangedWait,
  type ClaimedText,
  type LeadArrival,
  type LeadStep,
  type LeadStepChanges,
  type LeadStepOver,
  type LeadStepWords,
  type PlacesToPlan,
  type PlannableStep,
  type PlannedStep,
  type PlannedWait,
  type TakenPlace,
  type UnmetLead,
} from "./lead-step.repository.js";
export {
  LeadRepository,
  type HiddenLead,
  type Lead,
  type LeadKeys,
  type LeadListInput,
  type LeadMatchInput,
  type LeadPageInput,
  type LeadPlace,
  type LeadText,
  type LeadToRecheck,
  type LeadUpdate,
  type LeadUpsert,
  type LeadWindow,
  type LeadWithContext,
  type RecheckScope,
  type UnsentLead,
} from "./lead.repository.js";
export {
  MessageTemplateRepository,
  type MessageTemplateCreate,
} from "./message-template.repository.js";
export {
  NewsStoryRepository,
  type NewsStory,
  type NewsStoryCreate,
  type NewsStoryPhoto,
} from "./news-story.repository.js";
export { OauthClientRepository } from "./oauth-client.repository.js";
export { OauthConsentRepository, type AppConnection } from "./oauth-consent.repository.js";
export type { CampaignIds } from "./of-campaign.js";
export {
  OrganizationInviteRepository,
  type OrganizationInvitePreview,
  type OrganizationInviteSendFields,
  type OrganizationInviteWithInviter,
  type OrganizationInviteWithInviterAndOrganization,
} from "./organization-invite.repository.js";
export {
  OrganizationMemberRepository,
  type OrganizationMemberWithUser,
} from "./organization-member.repository.js";
export {
  OrganizationSubscriptionRepository,
  type OrganizationSubscription,
  type OrganizationSubscriptionCreate,
  type OrganizationSubscriptionUpdate,
} from "./organization-subscription.repository.js";
export {
  OrganizationRepository,
  type OrganizationAccessProjection,
  type OrganizationCreate,
  type OrganizationMembershipAccess,
  type OrganizationsWithViewerAccess,
  type OrganizationUpdate,
  type OrganizationWithViewerAccess,
  type OrganizationWithViewerRole,
  type PreviewUseInput,
  type UnfinishedDeletion,
} from "./organization.repository.js";
export { PaddleAddressRepository, type PaddleAddress } from "./paddle-address.repository.js";
export {
  PersonRemovalRepository,
  type PersonAddresses,
  type PersonRow,
} from "./person-removal.repository.js";
export {
  PersonRepository,
  type ContactCheck,
  type PersonData,
  type PersonPicture,
} from "./person.repository.js";
export {
  ProductQueryRepository,
  type BuyerSearch,
  type DeadSearchLimits,
  type ProductQueryWithQuery,
} from "./product-query.repository.js";
export {
  isOnboarding,
  isSetUp,
  ProductRepository,
  type Product,
  type ProductCreate,
  type ProductUpdate,
} from "./product.repository.js";
export { ProviderHealthRepository } from "./provider-health.repository.js";
export {
  ProviderUsageRepository,
  type CostReservation,
  type OrganizationCostReservation,
  type QueryCostReservation,
  type UnpaidRunCost,
  type UnpaidRunKind,
} from "./provider-usage.repository.js";
export type { ReachablePerson } from "./reached-elsewhere.js";
export { RemovedPersonRepository } from "./removed-person.repository.js";
export type { AccountOwner, RunningSteps, TypesOfAccounts } from "./running-sequence.js";
export {
  SendingAccountRepository,
  type AccountAtUnipile,
  type RemovedAccountFilter,
  type SendingAccount,
  type SendingAccountFacts,
  type SendingAccountScope,
  type SendingAttempt,
} from "./sending-account.repository.js";
export {
  SequenceChangeRepository,
  type SequenceChangeCreate,
} from "./sequence-change.repository.js";
export {
  SequenceLeadRepository,
  type LeadIdentity,
  type ReachedLead,
  type SequenceMove,
  type SequencePlaceOfLead,
  type SequencePosition,
} from "./sequence-lead.repository.js";
export {
  SequencePeopleRepository,
  type PeoplePlace,
  type PersonInGroup,
  type SequenceCount,
} from "./sequence-people.repository.js";
export {
  SequenceRemovalRepository,
  type PersonInSequences,
} from "./sequence-removal.repository.js";
export {
  SignalGradeRepository,
  type GradeCounts,
  type LeadGrade,
  type PendingGrade,
  type ScoredGradeWithSignal,
  type SignalGradeResult,
  type SignalGradeWithSignal,
} from "./signal-grade.repository.js";
export {
  SignalQueryRepository,
  type SignalQuery,
  type SignalQueryCreate,
} from "./signal-query.repository.js";
export {
  EMPLOYEE_SIGNAL_ENDING,
  REACTION_SIGNAL_START,
  SignalRepository,
  type HandleAuthor,
  type PeopleLimit,
  type SignalAuthor,
  type SignalCreate,
  type StoredAuthor,
} from "./signal.repository.js";
export { SystemRepository } from "./system.repository.js";
export { UserRepository } from "./user.repository.js";
