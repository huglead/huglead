import type {
  LeadCampaignDto,
  LeadContactDto,
  LeadDetailsDto,
  LeadPreviewDto,
  LeadSignalDto,
  PreviewLeadDto,
} from "@huglead/shared/dtos";

export const CAMPAIGN: LeadCampaignDto = {
  id: "4d9f6a0e-7c1b-4b59-9a3f-2f6f0f1f7a11",
  name: "Design studios",
};

export function previewLeadFixture(lead: Partial<PreviewLeadDto> = {}): PreviewLeadDto {
  return {
    campaign: CAMPAIGN,
    company: "Orbit Studio",
    companyLogoUrl: null,
    foundAt: "2026-06-01T08:00:00.000Z",
    hasPerson: true,
    id: "5b0f2c1e-2f0f-4a7b-8f55-0c3f1f1a7d10",
    industry: "Design Services",
    location: "Lisbon, Portugal",
    lacksMessage: false,
    name: "Robin Orbit",
    photoUrl: null,
    rejectionCode: null,
    rejectionReason: null,
    role: "Studio owner",
    score: 82,
    signal: { kind: "complaining", source: "reddit" },
    signalCount: 1,
    status: "new",
    whyNow: "Waits weeks for clients to pay",
    ...lead,
  };
}

export function contactFixture(contact: Partial<LeadContactDto> = {}): LeadContactDto {
  return {
    canTypeCompany: false,
    edited: {
      company: null,
      email: null,
      linkedinUrl: null,
      location: null,
      name: null,
      position: null,
      xUrl: null,
    },
    email: null,
    emailAt: null,
    foundFrom: null,
    foundThrough: null,
    isCompanyOnly: false,
    site: null,
    suggestedProfileUrl: null,
    ...contact,
  };
}

export function leadSignalFixture(signal: Partial<LeadSignalDto> = {}): LeadSignalDto {
  return {
    id: "signal-0",
    kind: "asking",
    postedAt: "2026-06-01T08:00:00.000Z",
    source: "linkedin",
    text: "Any tips?",
    url: "https://www.linkedin.com/posts/robin",
    whyNow: null,
    ...signal,
  };
}

export function leadDetailsFixture(lead: Partial<LeadDetailsDto> = {}): LeadDetailsDto {
  return {
    ...previewLeadFixture(),
    companyDetails: null,
    companyLookup: null,
    contact: contactFixture(),
    contactSearch: null,
    draft: null,
    messages: [],
    profiles: { linkedin: null, reddit: null, x: null },
    signals: [],
    status: "ready",
    templateIssue: null,
    ...lead,
  };
}

export function leadPreviewFixture(preview: Partial<LeadPreviewDto> = {}): LeadPreviewDto {
  return {
    leads: [],
    photosPending: false,
    posts: { found: 0, read: 0 },
    retryAt: null,
    searches: { done: 0, planning: false, sources: ["linkedin", "reddit", "x"], total: 9 },
    status: "searching",
    ...preview,
  };
}
