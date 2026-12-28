import type { Company, LeadWithContext } from "@huglead/db";
import type { ContactSearchState, LeadContactDto } from "@huglead/shared/dtos";
import { profilesInBio } from "./enrichment/bio.js";
import { foundContactOf, isCompanyOnly } from "./enrichment/contact-clues.js";
import { canTypeCompany } from "./enrichment/contact-edits.js";
import { emailAtOf } from "./enrichment/email-company.js";
import { hasOtherLinkedIn, shownPersonOf } from "./lead-facts.js";
import { canonicalProfileUrl, profileHash, removedProfilesOf } from "./person.js";

const ASKING: ReadonlySet<ContactSearchState | null> = new Set([
  "needs_details",
  "not_found",
  "not_offered",
  "wrong_person",
]);

export const NO_CONTACT: LeadContactDto = {
  canTypeCompany: false,
  edited: {
    company: null,
    email: null,
    linkedinUrl: null,
    name: null,
    position: null,
    xUrl: null,
  },
  email: null,
  emailAt: null,
  foundFrom: null,
  isCompanyOnly: false,
  site: null,
  suggestedProfileUrl: null,
};

async function suggestedProfileOf(lead: LeadWithContext): Promise<string | null> {
  const { linkedinUrl, xUrl } = shownPersonOf(lead);
  const isUnknown = { linkedin: linkedinUrl === null, x: xUrl === null };
  const named = [lead.person?.headline, lead.topSignal?.authorHeadline]
    .flatMap(profilesInBio)
    .filter(({ network }) => isUnknown[network])
    .map(({ network, url }) => ({ network, url: canonicalProfileUrl(url) }))
    .filter(({ url }) => url !== null && !lead.contactRejected.includes(profileHash(url)));
  const best = named.find(({ network }) => network === "linkedin") ?? named[0];
  const url = best?.url ?? null;

  return url === null || (await removedProfilesOf([url])).size > 0 ? null : url;
}

function siteOf(lead: LeadWithContext): LeadContactDto["site"] {
  const { siteEmail: email, siteUrl: url } = lead;
  const isHidden = hasOtherLinkedIn(lead) || shownPersonOf(lead).email !== null;

  return isHidden || email === null || url === null ? null : { email, url };
}

export async function leadContactOf(
  lead: LeadWithContext,
  company: Company | undefined,
  search: ContactSearchState | null,
): Promise<LeadContactDto> {
  return {
    canTypeCompany: canTypeCompany(lead, company),
    edited: {
      company: lead.editedCompany,
      email: lead.editedEmail,
      linkedinUrl: lead.editedLinkedinUrl,
      name: lead.editedName,
      position: lead.editedPosition,
      xUrl: lead.editedXUrl,
    },
    email: shownPersonOf(lead).email,
    emailAt: await emailAtOf(lead, company),
    foundFrom: foundContactOf(lead)?.from ?? null,
    isCompanyOnly: isCompanyOnly(lead),
    site: siteOf(lead),
    suggestedProfileUrl: ASKING.has(search) ? await suggestedProfileOf(lead) : null,
  };
}
