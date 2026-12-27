import type { LeadMessageDto } from "@huglead/shared/dtos";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messageLink } from "../../src/lib/message-link";

const LINK_MAX_LENGTH = 2000;
const X_POST = "https://x.com/robin/status/1893";
const X_REPLY = "https://x.com/intent/tweet?in_reply_to=1893";
const REDDIT_POST = "https://www.reddit.com/r/smallbusiness/comments/1abc/";
const REDDIT_PROFILE = "https://reddit.com/user/late_payer-7";
const REDDIT_COMPOSE =
  "https://www.reddit.com/message/compose/?to=late_payer-7&subject=About%20your%20post";
const LINKEDIN_POST = "https://www.linkedin.com/posts/robin_activity-1";
const LINKEDIN_PROFILE = "https://linkedin.com/in/robin";
const EMAIL = "robin@orbit.example";

function messageTo(
  channel: LeadMessageDto["channel"],
  sendTo: string | null,
  message: Partial<LeadMessageDto> = {},
): LeadMessageDto {
  return { channel, sendTo, sent: false, subject: null, text: "Hi & a look?", ...message };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the link of a message that wasn't sent", () => {
  it.each([
    ["reply", X_POST, `${X_REPLY}&text=Hi%20%26%20a%20look%3F`, "X"],
    ["direct", "https://x.com/robin", "https://x.com/robin", "X"],
    ["reply", REDDIT_POST, REDDIT_POST, "Reddit"],
    ["direct", REDDIT_PROFILE, `${REDDIT_COMPOSE}&message=Hi%20%26%20a%20look%3F`, "Reddit"],
    ["reply", LINKEDIN_POST, LINKEDIN_POST, "LinkedIn"],
    ["direct", LINKEDIN_PROFILE, LINKEDIN_PROFILE, "LinkedIn"],
    ["email", EMAIL, `mailto:${EMAIL}?body=Hi%20%26%20a%20look%3F`, "email"],
    ["reply", "https://x.com/robin/articles/7", "https://x.com/robin/articles/7", "X"],
    ["reply", "https://notx.com/robin/status/1", "https://notx.com/robin/status/1", "post"],
    ["direct", "https://orbit.example/robin", "https://orbit.example/robin", "profile"],
  ] as const)("for a %s to %s opens %s", (channel, sendTo, href, place) => {
    expect(messageLink(messageTo(channel, sendTo))).toEqual({
      href,
      label: `Copy and open ${place}`,
    });
  });

  it("fills in an email's subject, and keeps every kind of line break", () => {
    const message = { subject: "Two & more?", text: "Hi,\n\na look?\r\nRobin" };

    expect(messageLink(messageTo("email", EMAIL, message))?.href).toBe(
      `mailto:${EMAIL}?subject=Two%20%26%20more%3F&body=Hi%2C%0D%0A%0D%0Aa%20look%3F%0D%0ARobin`,
    );
  });

  it("is only the address for a long email without a subject", () => {
    const text = "a".repeat(LINK_MAX_LENGTH);

    expect(messageLink(messageTo("email", EMAIL, { text }))?.href).toBe(`mailto:${EMAIL}`);
  });

  it("names the site in Safari 17, which has no URL.parse", () => {
    vi.spyOn(URL, "parse").mockImplementation(() => {
      throw new TypeError("URL.parse is not a function");
    });

    expect(messageLink(messageTo("reply", REDDIT_POST))?.label).toBe("Copy and open Reddit");
  });

  it("doesn't exist without an address", () => {
    expect(messageLink(messageTo("direct", null))).toBeNull();
  });

  it("is never too long, and carries the whole text or, when that can't fit, none of it", () => {
    const text = fc.string({
      maxLength: LINK_MAX_LENGTH + 100,
      minLength: 1,
      size: "max",
      unit: fc.constantFrom("a", "Z", " ", "+", "&", "%", "\n", "ğ", "語", "\u{1F525}", "\u{D83D}"),
    });
    const place = fc.constantFrom(
      { empty: X_REPLY, field: "text", message: messageTo("reply", X_POST) },
      { empty: REDDIT_COMPOSE, field: "message", message: messageTo("direct", REDDIT_PROFILE) },
      {
        empty: `mailto:${EMAIL}?subject=Hi`,
        field: "body",
        message: messageTo("email", EMAIL, { subject: "Hi" }),
      },
    );

    fc.assert(
      fc.property(place, text, ({ empty, field, message }, written) => {
        const href = messageLink({ ...message, text: written })?.href ?? expect.fail("No link");
        const carried = new URL(href).searchParams.get(field)?.replaceAll("\r\n", "\n");
        const readable = new TextDecoder().decode(new TextEncoder().encode(written));
        const value = field === "body" ? readable.replaceAll("\n", "\r\n") : readable;
        const filled = `${empty}&${field}=${encodeURIComponent(value)}`;

        expect(href.length).toBeLessThanOrEqual(LINK_MAX_LENGTH);
        expect(href.startsWith(empty)).toBe(true);
        expect(carried).toBe(filled.length <= LINK_MAX_LENGTH ? readable : undefined);
      }),
    );
  });
});

describe("the link of a message that was sent", () => {
  it.each([
    ["reply", X_POST, X_POST, "Open post"],
    ["direct", REDDIT_PROFILE, REDDIT_PROFILE, "Open profile"],
    ["email", EMAIL, `mailto:${EMAIL}`, "Open email"],
  ] as const)("for a %s fills in nothing", (channel, sendTo, href, label) => {
    const message = messageTo(channel, sendTo, { sent: true, subject: "Two & more?" });

    expect(messageLink(message)).toEqual({ href, label });
  });
});
