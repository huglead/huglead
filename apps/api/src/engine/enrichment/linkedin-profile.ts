import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { engineConstants } from "../constants.js";
import { hasUsableKey, reportMissingKey } from "../missing-key.js";
import {
  canonicalProfileUrl,
  decodedUrl,
  linkedInMemberIdOf,
  linkedInMemberUrl,
  profileHash,
} from "../person.js";
import { companyPageUrl } from "../profile/competitors.js";
import { reservedTreg } from "../reserved-treg.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import { COST_MICROS_PER_USD } from "../vendors/treg.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import type { ProfileAnswer, ProfileClues } from "./lead-profile.js";
import { type FoundPerson, NOTHING_FOUND } from "./people.js";

const ENDPOINT = "harvestapi.linkedin.user.profile.main";
const PROFILE_PATH = "/in/";
const PAGE_NAME = /^[^\s/?#]+$/;

const PictureSchema = z.object({ url: OptionalTextSchema }).nullable().catch(null);

const PositionSchema = z.object({
  position: OptionalTextSchema,
  companyName: OptionalTextSchema,
  companyLinkedinUrl: OptionalTextSchema,
  companyUniversalName: OptionalTextSchema,
  companyLogo: PictureSchema,
});

const ProfileSchema = z.object({
  id: OptionalTextSchema,
  publicIdentifier: OptionalTextSchema,
  firstName: OptionalTextSchema,
  lastName: OptionalTextSchema,
  headline: OptionalTextSchema,
  photo: OptionalTextSchema,
  profilePicture: PictureSchema,
  location: z
    .object({
      linkedinText: OptionalTextSchema,
      parsed: z.object({ text: OptionalTextSchema }).nullable().catch(null),
    })
    .nullable()
    .catch(null),
  currentPosition: z.array(PositionSchema).catch([]),
});

const ProfileAnswerSchema = z.object({ element: ProfileSchema.nullable() });

type Profile = z.infer<typeof ProfileSchema>;
type Position = z.infer<typeof PositionSchema>;

function companyPageOf({
  companyLinkedinUrl,
  companyUniversalName: name,
}: Position): string | null {
  const isPageName = name !== null && PAGE_NAME.test(name);
  return companyPageUrl(isPageName ? `https://linkedin.com/company/${name}` : companyLinkedinUrl);
}

function employerOf([position]: readonly Position[]): Partial<FoundPerson> {
  return position === undefined
    ? {}
    : {
        company: cleanUntrustedField(position.companyName),
        companyLinkedinUrl: companyPageOf(position),
        companyLogoUrl: position.companyLogo?.url ?? null,
        role: cleanUntrustedField(position.position),
      };
}

function profileUrlsOf({ id, publicIdentifier }: Profile): string[] {
  const handle = publicIdentifier === null ? "" : encodeURIComponent(publicIdentifier);

  return [
    handle === "" ? null : canonicalProfileUrl(`https://linkedin.com/in/${handle}`),
    linkedInMemberUrl(id ?? ""),
  ].filter((url) => url !== null);
}

function toFoundPerson(profile: Profile): FoundPerson {
  const { currentPosition, firstName, headline, lastName, location, photo } = profile;

  return {
    ...NOTHING_FOUND,
    ...employerOf(currentPosition),
    avatarUrl: photo ?? profile.profilePicture?.url ?? null,
    headline,
    location: cleanUntrustedField(location?.parsed?.text ?? location?.linkedinText),
    name: cleanUntrustedField([firstName, lastName].filter(Boolean).join(" ")),
    profileUrls: profileUrlsOf(profile),
  };
}

function identifierOf(profileUrl: string): Record<string, string> {
  const profileId = linkedInMemberIdOf(profileUrl);

  return profileId === null
    ? { publicIdentifier: decodedUrl(new URL(profileUrl).pathname.slice(PROFILE_PATH.length)) }
    : { profileId };
}

export async function lookUpLinkedInProfile({
  leadId,
  productId,
  profileUrl,
}: ProfileClues): Promise<ProfileAnswer> {
  if (!hasUsableKey("TREG_TOKEN")) {
    await reportMissingKey("TREG_TOKEN");
    return "not_asked";
  }

  const day = Math.floor(Date.now() / time.ONE_DAY);
  const person = profileHash(profileUrl);
  const { maxCostMicros, monthlyMaxMicros } = engineConstants.profileLookups.linkedin;
  const treg = await reservedTreg({
    attempt: { id: person, nextRunAt: new Date(day * time.ONE_DAY) },
    calls: 1,
    leadId,
    maxCostMicros,
    monthlyMaxMicros,
    operation: ENDPOINT,
    productId,
    reservation: `person:${person}:${productId}:${String(day)}`,
  });

  if (treg === null) {
    return "not_asked";
  }

  const answer = await treg.request({
    endpoint: ENDPOINT,
    method: "GET",
    params: { main: "true", ...identifierOf(profileUrl) },
    maxCostUsd: maxCostMicros / COST_MICROS_PER_USD,
    item: "profile",
    schema: ProfileAnswerSchema,
  });

  return answer?.element == null ? "no_match" : toFoundPerson(answer.element);
}
