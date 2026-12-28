import * as z from "zod";
import { engineConstants } from "../constants.js";
import { personNameOf } from "../person-name.js";
import { canonicalProfileUrl, isReadableLinkedIn } from "../person.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { contextDevClient, maxCredits } from "../vendors/context-dev.js";
import { OptionalTextSchema, usableItems } from "../vendors/vendor-answer.js";
import { squashed } from "./plain-terms.js";
import { claims, fullNameIn, isTitledAfter } from "./proof.js";

export interface ProfileClues {
  companies: readonly string[];
  fullName: string;
  place: string;
}

export interface FoundProfile {
  name: string;
  profileUrl: string;
}

const LINKEDIN_HOST = "linkedin.com";
const MAX_RESULTS = 10;
const MAX_TEXT_LENGTH = 1000;
const TITLE_PARTS = /\s[-\u2013\u2014|]\s/;
const LINKEDIN_END = /\s[-\u2013\u2014|]\sLinkedIn$/i;

const TextSchema = OptionalTextSchema.transform((text) =>
  (text ?? "").slice(0, MAX_TEXT_LENGTH).trim(),
);

const SearchAnswerSchema = z.object({
  results: usableItems(z.object({ description: TextSchema, title: TextSchema, url: z.string() })),
});

type SearchResult = z.infer<typeof SearchAnswerSchema>["results"][number];

// The title of a profile starts with whose it is. Any other page only mentions them.
function shownNameIn(title: string, fullName: string): string | null {
  const name = fullNameIn(personNameOf(title.split(TITLE_PARTS)[0]));

  return name !== null && squashed(name) === squashed(fullName) ? cleanUntrustedField(name) : null;
}

function profileIn(
  { description, title, url }: SearchResult,
  { companies, fullName }: ProfileClues,
): FoundProfile[] {
  const name = shownNameIn(title, fullName);
  const profileUrl = canonicalProfileUrl(url);
  const headline = title.replace(LINKEDIN_END, "").split(TITLE_PARTS).slice(1).join(" - ");
  const isThere =
    isTitledAfter(headline, companies) ||
    claims(headline, companies) ||
    claims(description, companies);

  return name !== null && isThere && profileUrl !== null && isReadableLinkedIn(profileUrl)
    ? [{ name, profileUrl }]
    : [];
}

export async function searchProfiles(
  clues: ProfileClues,
  recordUsage: RecordUsage,
): Promise<FoundProfile[]> {
  const { results } = await contextDevClient(recordUsage).request({
    operation: "web.search",
    highestCredits: maxCredits.search,
    method: "POST",
    path: "/search",
    body: {
      query: `${clues.fullName} ${clues.place}`,
      limit: MAX_RESULTS,
      index: { id: "web", includeDomains: [LINKEDIN_HOST] },
    },
    schema: SearchAnswerSchema,
    timeoutMs: engineConstants.contactSearch.steps.web.timeoutMs,
  });
  const found = results.flatMap((result) => profileIn(result, clues));

  return [...new Map(found.map((profile) => [profile.profileUrl, profile])).values()];
}
