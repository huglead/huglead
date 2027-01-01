import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseHtml, plainTextOf } from "../../../../src/lib/web/html-page.js";
import { cpuTimeMs } from "../../../helpers/cpu-time.js";

function hiddenByCloudflare(address: string, key = 42): string {
  const bytes = [key, ...Array.from(Buffer.from(address), (byte) => byte ^ key)];
  return Buffer.from(bytes).toString("hex");
}

describe("parseHtml", () => {
  it("reads the title, the links and the text a visitor sees", () => {
    const page = parseHtml(`<!doctype html>
      <title>Orbit &amp; Co &mdash; Robin&#39;s studio</title>
      <style>a { color: red }</style>
      <script>const mail = "script@orbit.example";</script>
      <!-- <a href="/hidden">hidden@orbit.example</a> -->
      <nav><a class="nav" href="/about">About</a><a href='/team?a=1&amp;b=2'>Team</a></nav>
      <p>By Robin&nbsp;Orbit, &#x201C;founder&#x201D; <a href=https://x.com/robin_orbit>on X</a>`);

    expect(page.title).toBe("Orbit & Co &mdash; Robin's studio");
    expect(page.links).toEqual(["/about", "/team?a=1&b=2", "https://x.com/robin_orbit"]);
    expect(page.text).toContain("By Robin Orbit, \u201Cfounder\u201D");
    expect(page.text).not.toMatch(/script@|hidden@|color/u);
  });

  it.each([
    ["no title", "<p>Hello</p>"],
    ["an empty title", "<title></title><h1>Orbit</h1>"],
    ["a blank title", "<title> </title>"],
  ])("has no title on a page with %s", (_case, html) => {
    expect(parseHtml(html).title).toBeNull();
  });

  it("keeps a title short and on one line", () => {
    expect(parseHtml("<title> Orbit \n  |\t Invoices </title>").title).toBe("Orbit | Invoices");
    expect(parseHtml(`<title>${"Orbit".repeat(1000)}</title>`).title).toHaveLength(300);
  });

  it("takes the page's own title and not the one of a drawing on it", () => {
    expect(parseHtml("<title>Orbit</title><svg><title>Logo</title></svg>").title).toBe("Orbit");
  });

  it("reads an address that Cloudflare hides in the text or behind a link", () => {
    const hidden = hiddenByCloudflare("robin@orbit.example");
    const page = parseHtml(
      `<span class="__cf_email__" data-cfemail="${hidden}">[email&#160;protected]</span>
       <a href="/cdn-cgi/l/email-protection#${hidden}">Write to me</a>`,
    );

    expect(page.hiddenAddresses).toEqual(["robin@orbit.example"]);
    expect(page.links).toEqual(["mailto:robin@orbit.example"]);
  });

  it.each([
    ["a link without an address", "<a name=top>Top</a>", []],
    ["a link with an empty address", '<a href="">Top</a>', []],
    ["an address of something else than a link", '<link href="/style.css"><abbr>', []],
    ["an attribute that only ends in href", '<a data-href="/no" href="/yes">', ["/yes"]],
    ["a tag that never ends", '<a href="/last"', ["/last"]],
    ["a comment that never ends", '<a href="/first"><!-- <a href="/no">', ["/first"]],
    ["a stray bracket", '1 < 2 <a href="/yes">', ["/yes"]],
  ])("reads the links of a page with %s", (_case, html, links) => {
    expect(parseHtml(html).links).toEqual(links);
  });

  it.each([
    ["&#0;", "&#0;"],
    ["&#9999999;", "&#9999999;"],
    ["&#xFFFFFF;", "&#xFFFFFF;"],
    ["&unknown;", "&unknown;"],
    ["&AMP;&commat;&period;", "&@."],
  ])("reads the entity %s as %s", (html, text) => {
    expect(parseHtml(html).text).toBe(text);
  });

  it("reads hostile markup once, however long it is", () => {
    const piece = fc.constantFrom(
      "<",
      "<a ",
      "<!--",
      "<script",
      "</script",
      "href=",
      " ",
      '"',
      "&#",
    );

    fc.assert(
      fc.property(fc.array(piece, { maxLength: 6, minLength: 1 }), (pieces) => {
        const startedAt = cpuTimeMs();
        parseHtml(pieces.join("").repeat(20_000));
        expect(cpuTimeMs() - startedAt).toBeLessThan(2_000);
      }),
      { numRuns: 30 },
    );
  });
});

describe("plainTextOf", () => {
  it.each([
    ["paragraphs", "<p>Hi Odalys,</p>\n<p>how are\n you?</p>", "Hi Odalys,\n\nhow are you?"],
    ["lines", "Hi<br>there<BR/>you", "Hi\nthere\nyou"],
    ["a list", "<ul><li>One</li><li>Two</li></ul>", "One\nTwo"],
    ["a table", "<table><tr><td>A</td></tr><tr><td>B</td></tr></table>", "A\nB"],
    ["entities", "R&#38;D &lt;3 &amp;amp;", "R&D <3 &amp;"],
    [
      "links",
      '<a href="https://acme.example/?a=1&amp;b=2">See it</a> or <a href="mailto:a@b.example">write</a>',
      "See it (https://acme.example/?a=1&b=2) or write",
    ],
    ["a link without an address", "<a name=x>Here</a>", "Here"],
    [
      "nothing of its head, styles and comments",
      "<html><head><title>No</title><style>p{}</style></head><body><!-- no --><style>a{}</style>Yes</body></html>",
      "Yes",
    ],
  ])("reads %s", (_name, html, text) => {
    expect(plainTextOf(html)).toBe(text);
  });
});
