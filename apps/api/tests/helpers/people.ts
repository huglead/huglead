import type { LeadWithContext, Person, Signal } from "@huglead/db";
import { NOTHING_TYPED } from "../../src/engine/lead-facts.js";

const CREATED_AT = new Date("2026-12-24T00:00:00.000Z");

export const NO_CONTACT = { ...NOTHING_TYPED, contactPerson: null, namedCompanyId: null };

export function newPerson(data: Partial<Person> = {}): Person {
  return {
    id: "person-1",
    avatarUrl: null,
    company: null,
    companyId: null,
    contactCheckedAt: null,
    contactClues: null,
    contactMatched: null,
    createdAt: CREATED_AT,
    email: null,
    enrichedAt: null,
    foundCompanyId: null,
    headline: null,
    linkedinUrl: null,
    location: null,
    name: null,
    profileUrl: "https://linkedin.com/in/robin-orbit",
    redditJoinedAt: null,
    redditKarma: null,
    redditKarmaReadAt: null,
    redditSuspended: null,
    role: null,
    updatedAt: CREATED_AT,
    xUrl: null,
    ...data,
  };
}

export function newStoredSignal(data: Partial<Signal> = {}): Signal {
  return {
    id: "signal-1",
    authorAvatarUrl: null,
    authorHandle: null,
    authorHeadline: null,
    authorMemberUrl: null,
    authorName: null,
    authorProfileUrl: null,
    companyDomain: null,
    companyName: null,
    createdAt: CREATED_AT,
    externalId: "post-1",
    kind: "asking",
    parentUrl: null,
    postedAt: CREATED_AT,
    source: "linkedin",
    text: "Chasing late invoices again.",
    url: "https://forum.example/posts/1",
    ...data,
  };
}

export function newLead(data: Partial<LeadWithContext> = {}): LeadWithContext {
  return {
    ...NO_CONTACT,
    id: "lead-1",
    approachedAt: null,
    campaignId: "product-1",
    channel: null,
    channelReason: null,
    companyKey: null,
    contactFailedAt: null,
    contactFromSite: null,
    contactKey: null,
    contactPersonId: null,
    contactRejected: [],
    contactRequestedAt: null,
    contactSearchedAt: null,
    contactSearches: {},
    createdAt: CREATED_AT,
    draftFailedAt: null,
    draftRequestedAt: null,
    keysAt: null,
    keysVersion: null,
    linksCheckedAt: null,
    lookupEndedAt: null,
    messages: {},
    organizationId: "organization-1",
    person: null,
    personId: null,
    personKey: "https://linkedin.com/in/robin-orbit",
    productId: "product-1",
    rejectionCode: null,
    rejectionReason: null,
    searchKey: null,
    sentChannel: null,
    sentText: null,
    siteEmail: null,
    siteUrl: null,
    status: "ready",
    statusChangedAt: CREATED_AT,
    topScore: 80,
    topSignal: newStoredSignal(),
    topSignalId: "signal-1",
    updatedAt: CREATED_AT,
    ...data,
  };
}
