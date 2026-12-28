import type { LeadWithContext } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { engineConstants } from "../constants.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import { readXAccount, type XAccount } from "../vendors/socialdata.js";
import { resolvedBio, shortLinkResolver } from "./bio.js";
import { askForLinks } from "./links-ask.js";

const { timeoutMs } = engineConstants.redditLinks.steps.account;

export type SameUsernameAccount = Pick<XAccount, "avatarUrl" | "bio" | "name" | "website">;

// The vendor reads some usernames as ids, so its answer has to be the account that was asked for.
export async function accountNamed(
  username: string,
  lead: LeadWithContext,
): Promise<SameUsernameAccount | null> {
  const account = await askForLinks(lead, "account", async (recordUsage) =>
    readXAccount(username, timeoutMs, recordUsage),
  );

  if (account === null || account.isProtected || account.handle.toLowerCase() !== username) {
    return null;
  }

  const resolve = shortLinkResolver(time.FIVE_SECONDS);
  const [bio, website] = await Promise.all([
    resolvedBio(account.bio, resolve),
    resolvedBio(account.website, resolve),
  ]);

  return { avatarUrl: account.avatarUrl, bio, name: cleanUntrustedField(account.name), website };
}
