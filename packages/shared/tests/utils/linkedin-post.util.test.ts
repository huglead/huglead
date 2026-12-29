import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isSameLinkedinPost,
  linkedinPostId,
  mayPostComment,
} from "../../src/utils/linkedin-post.util.js";

const POST =
  "https://www.linkedin.com/posts/robin-example_studio-activity-7312345678901234567-AbCd";
const URN = "https://www.linkedin.com/feed/update/urn:li:activity:7312345678901234567";
const ID = "activity:7312345678901234567";

const slug = fc.stringMatching(/^[\w-]{0,40}$/);
const digits = fc.stringMatching(/^[1-9]\d{17,18}$/);
const type = fc.constantFrom("activity", "ugcPost");

describe("the number of a LinkedIn post", () => {
  it.each([
    [POST, ID],
    [`${POST}/`, ID],
    [`${POST}?utm_source=share&rcm=ACoAAB`, ID],
    ["https://linkedin.com/posts/robin_activity-7312345678901234567-a-_D", ID],
    ["https://de.linkedin.com/posts/robin_studio-activity-7312345678901234567", ID],
    ["https://www.linkedin.com/posts/orbit_week-ugcPost-73123-AbCd", "ugcPost:73123"],
    [URN, ID],
    [`${URN}/`, ID],
    ["https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A7312345678901234567", ID],
  ])("is read from %s", (address, expected) => {
    expect(linkedinPostId(address)).toBe(expected);
  });

  it.each([
    ["a share", "https://www.linkedin.com/posts/robin_studio-share-7312345678901234567-AbCd"],
    ["a share's urn", "https://www.linkedin.com/feed/update/urn:li:share:7312345678901234567"],
    [
      "words that look like a number in a share's address",
      "https://www.linkedin.com/posts/robin_our-activity-2024-share-7312345678901234567-AbCd",
    ],
    ["a post in a group", "https://www.linkedin.com/feed/update/urn:li:groupPost:73-7312345678"],
    ["an article", "https://www.linkedin.com/pulse/our-activity-7312345678901234567-robin"],
    ["a profile", "https://www.linkedin.com/in/robin-activity-7312345678901234567-AbCd"],
    ["a comment", `${URN}?commentUrn=urn%3Ali%3Acomment%3A%28activity%3A73%2C74%29`],
    ["a comment in the newer form", `${URN}?dashCommentUrn=urn%3Ali%3Afsd_comment%3A%2874%29`],
    ["another site", "https://x.com/posts/robin_studio-activity-7312345678901234567-AbCd"],
    [
      "a site that only looks like LinkedIn",
      "https://linkedin.com.evil.example/feed/update/urn:li:activity:73",
    ],
    ["another scheme", "ftp://www.linkedin.com/feed/update/urn:li:activity:73"],
    ["an address inside another", `https://evil.example/?to=${URN}`],
    ["no address", "robin_studio-activity-7312345678901234567-AbCd"],
    ["nothing", ""],
  ])("isn't read from %s", (_what, address) => {
    expect(linkedinPostId(address)).toBeNull();
  });

  it("is always the one the address ends with, whatever the words before it say", () => {
    fc.assert(
      fc.property(slug, type, digits, fc.stringMatching(/^\w{4}$/), (words, kind, id, end) => {
        const address = `https://www.linkedin.com/posts/robin_${words}-${kind}-${id}-${end}`;
        expect(linkedinPostId(address)).toBe(`${kind}:${id}`);
      }),
    );
  });

  it("is never read from an address that ends with another kind of number", () => {
    fc.assert(
      fc.property(slug, type, digits, digits, (words, kind, id, shareId) => {
        const address = `https://www.linkedin.com/posts/robin_${words}-${kind}-${id}-share-${shareId}-AbCd`;
        expect(linkedinPostId(address)).toBeNull();
      }),
    );
  });
});

describe("two addresses of LinkedIn posts", () => {
  it.each([
    ["one post in both forms", POST, `${URN}/`, true],
    ["one post with other words", POST, POST.replace("studio", "office"), true],
    ["two posts", POST, URN.replace("7312", "7313"), false],
    ["two kinds of number", POST, URN.replace("activity", "ugcPost"), false],
    ["no posts", "https://x.com/robin/status/73", "https://x.com/robin/status/73", false],
  ])("lead to the same one for %s", (_what, left, right, expected) => {
    expect(isSameLinkedinPost(left, right)).toBe(expected);
    expect(isSameLinkedinPost(right, left)).toBe(expected);
  });
});

describe("posting a comment", () => {
  it.each([
    ["Same here, 3 @ a time works for us.", true],
    ["Ends with @", true],
    ["Ask @robin about it.", false],
    ["Write to robin@example.com.", false],
    ["Ask @1robin about it.", false],
    ["Ask @<ACoAAB> about it.", false],
    ["Fragen Sie @Özgür.", false],
  ])("with the text %j is possible: %j", (text, expected) => {
    expect(mayPostComment(POST, text)).toBe(expected);
  });

  it("needs the number of a post", () => {
    expect(mayPostComment("https://x.com/robin/status/73", "Same here.")).toBe(false);
  });
});
