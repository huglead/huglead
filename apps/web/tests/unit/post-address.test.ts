import { expect, it } from "vitest";
import { postHref, readPostId } from "../../src/lib/post-address";

it("keeps the open post in the address of its page", () => {
  const address = new URL(postHref("/acme/news", "a b"), "https://huglead.com");

  expect(address.pathname).toBe("/acme/news");
  expect(readPostId(address.searchParams)).toBe("a b");
});

it.each(["", "post=", "story=1"])("knows an address without one: %j", (query) => {
  expect(readPostId(new URLSearchParams(query))).toBeNull();
});
