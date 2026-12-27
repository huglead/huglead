import type { MessageChannel, Signal } from "@huglead/db";
import { EVENT_KINDS } from "../grading/lead-score.js";
import { type ContactLead, shownPersonOf } from "../lead-facts.js";
import { isLinkedInPerson, isXPerson } from "../person.js";
import { hasOwnWords } from "../sources/engagement.js";
import { draftingConstants } from "./constants.js";

export interface LeadChannel {
  channel: MessageChannel;
  maxLength: number;
  sendTo: string | null;
}

interface ReachableLead extends ContactLead {
  topSignal: Pick<Signal, "externalId" | "kind" | "source" | "url"> | null;
}

const { directMaxLength, emailMaxLength, replyMaxLength, unaddressedDirectMaxLength } =
  draftingConstants;

const PROFILE_SITES = [
  { prefix: "https://linkedin.com/in/", maxLength: directMaxLength.linkedin },
  { prefix: "https://reddit.com/user/", maxLength: directMaxLength.reddit },
  { prefix: "https://x.com/", maxLength: directMaxLength.x },
];

function replyTo(signal: ReachableLead["topSignal"]): LeadChannel | null {
  if (signal === null || signal.source === "web") {
    return null;
  }

  const isInOwnThread = signal.kind === "engaging_own" && hasOwnWords(signal);

  if (EVENT_KINDS.has(signal.kind) && !isInOwnThread) {
    return null;
  }

  return { channel: "reply", maxLength: replyMaxLength[signal.source], sendTo: signal.url };
}

function directTo(profileUrl: string | null): LeadChannel | null {
  const site = PROFILE_SITES.find(({ prefix }) => profileUrl?.startsWith(prefix));

  return site === undefined || profileUrl == null
    ? null
    : { channel: "direct", maxLength: site.maxLength, sendTo: profileUrl };
}

function emailTo(address: string | null): LeadChannel | null {
  return address ? { channel: "email", maxLength: emailMaxLength, sendTo: address } : null;
}

/**
 * The network a lead was found on comes first, because that is where they wrote. The address there
 * is the one the panel shows, which can be a corrected one.
 */
function profileUrlsOf(lead: ReachableLead): Array<string | null> {
  const { linkedinUrl, xUrl } = shownPersonOf(lead);
  const foundAt = lead.person?.profileUrl ?? lead.personKey;
  const shown = [
    ...(isLinkedInPerson(foundAt) ? [linkedinUrl] : []),
    ...(isXPerson(foundAt) ? [xUrl] : []),
  ];

  return [...shown, foundAt, lead.personKey, linkedinUrl, xUrl];
}

export function leadChannels(lead: ReachableLead): LeadChannel[] {
  const { email } = shownPersonOf(lead);
  const channels = [
    replyTo(lead.topSignal),
    profileUrlsOf(lead)
      .map(directTo)
      .find((channel) => channel !== null) ?? null,
    emailTo(email),
  ].filter((channel) => channel !== null);

  return channels.length > 0
    ? channels
    : [{ channel: "direct", maxLength: unaddressedDirectMaxLength, sendTo: null }];
}
