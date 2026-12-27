import type { LeadContactDto, LeadDetailsDto } from "@huglead/shared/dtos";
import { type PersonProfile, personProfileAt } from "@huglead/shared/utils";
import { type EditLeadContactBody, leadContactSchemas } from "@huglead/shared/validators";
import * as z from "zod";
import { writtenAddress } from "./lead-contact";
import { optionalSchema } from "./optional-schema";

/** A field that stays empty, or was found by Huglead and can't be typed, is an empty text. */
export interface ContactFormValues {
  company: string;
  name: string;
  profile: string;
}

type DescribedLead = Pick<LeadDetailsDto, "contact" | "contactSearch" | "profiles">;

const NEEDS = "A LinkedIn profile is enough. Or a full name with a company or X profile.";
const NEEDS_NAME = "A LinkedIn profile or a full name is enough.";

export const TOO_LITTLE_TO_SEARCH =
  "Add a LinkedIn profile, or a full name with a company or X profile.";

const ProfileSchema = z
  .string()
  .trim()
  .transform((text, context): PersonProfile | null => {
    const profile = personProfileAt(text);

    if (profile === null && text !== "") {
      context.addIssue({
        code: "custom",
        message: "Enter the whole address, like linkedin.com/in/name or x.com/name",
      });
      return z.NEVER;
    }

    return profile;
  });

/** The field starts with an address that was typed before, so it replaces or clears that one. */
function profileChangeOf(
  profile: PersonProfile | null,
  { linkedinUrl, xUrl }: LeadContactDto["edited"],
): Pick<EditLeadContactBody, "linkedinUrl" | "xUrl"> {
  return {
    ...(linkedinUrl !== null && { linkedinUrl: null }),
    ...(linkedinUrl === null && xUrl !== null && { xUrl: null }),
    ...(profile !== null && { [`${profile.network}Url`]: profile.url }),
  };
}

export function contactFormSchema({
  canTypeCompany,
  edited,
}: Pick<LeadContactDto, "canTypeCompany" | "edited">): z.ZodType<
  EditLeadContactBody,
  ContactFormValues
> {
  return z
    .object({
      company: optionalSchema(leadContactSchemas.company),
      name: optionalSchema(leadContactSchemas.name),
      profile: ProfileSchema,
    })
    .transform(({ company, name, profile }) => ({
      ...(canTypeCompany && { company }),
      ...profileChangeOf(profile, edited),
      name,
    }));
}

export function contactFormValuesOf({
  edited: { company, linkedinUrl, name, xUrl },
  suggestedProfileUrl,
}: Pick<LeadContactDto, "edited" | "suggestedProfileUrl">): ContactFormValues {
  return {
    company: company ?? "",
    name: name ?? "",
    profile: writtenAddress(linkedinUrl ?? xUrl ?? suggestedProfileUrl),
  };
}

/** Whether the form starts with a profile from the person's own bio, which nobody checked yet. */
export function hasSuggestedProfile({
  edited: { linkedinUrl, xUrl },
  suggestedProfileUrl,
}: Pick<LeadContactDto, "edited" | "suggestedProfileUrl">): boolean {
  return suggestedProfileUrl !== null && linkedinUrl === null && xUrl === null;
}

export function searchNeedsOf({ contact, contactSearch, profiles }: DescribedLead): string {
  const isRestKnown = !contact.canTypeCompany || profiles.x !== null;
  // After a search that had a name, the same name alone finds nobody new.
  const isNameNew = contactSearch === "needs_details" || contact.isCompanyOnly;

  return isNameNew && isRestKnown ? NEEDS_NAME : NEEDS;
}
