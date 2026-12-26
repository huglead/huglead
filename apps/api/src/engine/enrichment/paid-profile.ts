import { claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { isLinkedInPerson, isRedditPerson, profileHash } from "../person.js";
import { VendorError } from "../vendor-error.js";
import type { ProfileAnswer, ProfileClues } from "./lead-profile.js";
import { lookUpLinkedInProfile } from "./linkedin-profile.js";
import { lookUpRedditProfile } from "./reddit-profile.js";

async function askNetwork(clues: ProfileClues): Promise<ProfileAnswer> {
  try {
    return await (isLinkedInPerson(clues.profileUrl)
      ? lookUpLinkedInProfile(clues)
      : lookUpRedditProfile(clues));
  } catch (err) {
    if (!(err instanceof VendorError) || err.isFree || err.retryable) {
      throw err;
    }

    // It was paid for and would fail the same way again.
    reportError(err, { extra: { phase: "profile_lookup", leadId: clues.leadId } });
    return "no_match";
  }
}

export async function lookUpPaidProfile(clues: ProfileClues): Promise<ProfileAnswer> {
  const { leadId, profileUrl } = clues;

  if (!isLinkedInPerson(profileUrl) && !isRedditPerson(profileUrl)) {
    return "no_match";
  }

  const key = `engine:profile-tries:${profileHash(profileUrl)}`;
  const { triesPerPerson } = engineConstants.profileLookups;
  const places = await claimPlaces([{ ...triesPerPerson, key }], { id: leadId });

  if (places === null) {
    return "not_asked";
  }

  let isFree = false;

  try {
    const answer = await askNetwork(clues);
    isFree = answer === "not_asked";
    return answer;
  } catch (err) {
    isFree = err instanceof VendorError && err.isFree;
    throw err;
  } finally {
    if (isFree) {
      await releasePlaces(places);
    }
  }
}
