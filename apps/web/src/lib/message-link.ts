import type { LeadMessageDto, MessageChannel } from "@huglead/shared/dtos";
import { isOnDomain } from "@huglead/shared/utils";
import { sourceNames } from "./lead-labels";

export interface MessageLink {
  href: string;
  label: string;
}

type SendableMessage = Pick<LeadMessageDto, "channel" | "subject" | "text"> & { sendTo: string };
type LinkField = readonly [name: string, value: string | null];

const LINK_MAX_LENGTH = 2000;
const REDDIT_SUBJECT = "About your post";
const REDDIT_PROFILE = /^https:\/\/reddit\.com\/user\/([\w-]+)$/u;
const WEB_HOST = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/u;
const X_POST = /^https:\/\/x\.com\/\w+\/status\/(\d+)$/u;
const HALF_CHARACTER = /\p{Surrogate}/gu;
const LINE_BREAK = /\r\n?|\n/gu;

const SITES = [
  { domain: "linkedin.com", name: sourceNames.linkedin },
  { domain: "reddit.com", name: sourceNames.reddit },
  { domain: "x.com", name: sourceNames.x },
];

const placeNames: Record<MessageChannel, string> = {
  direct: "profile",
  email: "email",
  reply: "post",
};

function siteName(address: string): string | undefined {
  const host = WEB_HOST.exec(address)?.[1] ?? "";
  return SITES.find(({ domain }) => isOnDomain(host, domain))?.name;
}

function filledLink(address: string, fields: readonly LinkField[]): string {
  const query = fields
    .flatMap(([name, value]) =>
      value ? [`${name}=${encodeURIComponent(value.replaceAll(HALF_CHARACTER, "\u{FFFD}"))}`] : [],
    )
    .join("&");
  const link = query === "" ? address : `${address}?${query}`;

  return link.length > LINK_MAX_LENGTH && fields.length > 0
    ? filledLink(address, fields.slice(0, -1))
    : link;
}

function composeAddress({ channel, sendTo, subject, text }: SendableMessage): string {
  switch (channel) {
    case "direct": {
      const username = REDDIT_PROFILE.exec(sendTo)?.[1];

      return username === undefined
        ? sendTo
        : filledLink("https://www.reddit.com/message/compose/", [
            ["to", username],
            ["subject", REDDIT_SUBJECT],
            ["message", text],
          ]);
    }
    case "email":
      return filledLink(`mailto:${sendTo}`, [
        ["subject", subject],
        ["body", text.replaceAll(LINE_BREAK, "\r\n")],
      ]);
    case "reply": {
      const postId = X_POST.exec(sendTo)?.[1];

      return postId === undefined
        ? sendTo
        : filledLink("https://x.com/intent/tweet", [
            ["in_reply_to", postId],
            ["text", text],
          ]);
    }
  }
}

export function messageLink({
  channel,
  sendTo,
  sent,
  subject,
  text,
}: LeadMessageDto): MessageLink | null {
  if (sendTo === null) {
    return null;
  }

  const place = placeNames[channel];

  return sent
    ? { href: channel === "email" ? `mailto:${sendTo}` : sendTo, label: `Open ${place}` }
    : {
        href: composeAddress({ channel, sendTo, subject, text }),
        label: `Copy and open ${siteName(sendTo) ?? place}`,
      };
}
