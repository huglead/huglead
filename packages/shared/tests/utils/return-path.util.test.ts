import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { routes } from "../../src/constants/route.constant.js";
import {
  postSignInPath,
  returnPathFromQuery,
  safeReturnPath,
  websiteInReturnPath,
  withReturnPath,
} from "../../src/utils/return-path.util.js";
import { websiteAddress } from "../../src/utils/website-address.util.js";

const SITE_ORIGINS = ["https://huglead.com", "http://localhost:3000"] as const;

const PIECES = [
  "/",
  "//",
  "\\",
  ".",
  "..",
  "%2e",
  "%2F",
  "%5C",
  "?",
  "#",
  "&",
  "=",
  "@",
  ":",
  "\t",
  "\n",
  "\r",
  " ",
  "account",
  "evil.example",
  "javascript:",
  "https:",
  "data:",
] as const;

const ValueArb = fc
  .array(fc.constantFrom(...PIECES), { maxLength: 8 })
  .map((parts) => parts.join(""));

const SitePathArb = fc
  .tuple(fc.webPath(), fc.option(fc.webQueryParameters()), fc.option(fc.webFragments()))
  .map(([path, query, fragment]) => {
    const page = `/${path.replace(/^\/+/u, "")}`;
    return `${page}${query === null ? "" : `?${query}`}${fragment === null ? "" : `#${fragment}`}`;
  })
  .filter((value) => !new URL(value, SITE_ORIGINS[0]).pathname.startsWith("//"));

function page(value: string, origin: string): string {
  const url = new URL(value, origin);
  return `${url.origin}${url.pathname}${url.search}${url.hash}`;
}

const LeavingSiteArb = fc.oneof(
  fc.webUrl(),
  fc.domain().map((host) => `//${host}/account`),
  fc.domain().map((host) => `/\\${host}/account`),
  fc.domain().map((host) => `\\\\${host}`),
  fc.domain().map((host) => `/\t/${host}`),
  fc.domain().map((host) => `/\n/${host}`),
  fc.domain().map((host) => `/.//${host}`),
  fc.domain().map((host) => `javascript://${host}/%0aalert(1)`),
  fc.domain().map((host) => host),
);

const AddressArb = fc
  .tuple(fc.domain(), fc.webPath(), fc.constantFrom("", ":8080"))
  .map(([host, path, port]) => websiteAddress(`${host}${port}${path}`))
  .filter((address) => address !== null);

function queryOf(params: Readonly<Record<string, string>>): URLSearchParams {
  return new URLSearchParams(new URLSearchParams(params).toString());
}

describe("safeReturnPath", () => {
  it("only ever returns a path that stays on whichever site follows it, and returns it unchanged when given it again", () => {
    fc.assert(
      fc.property(ValueArb, fc.constantFrom(...SITE_ORIGINS), (value, origin) => {
        const path = safeReturnPath(value);

        if (path === null) {
          return;
        }

        expect(new URL(path, origin).origin).toBe(origin);
        expect(path.startsWith("//")).toBe(false);
        expect(path).not.toContain("\\");
        expect(safeReturnPath(path)).toBe(path);
      }),
    );
  });

  it("keeps a page on the site, query and fragment included, as the same address", () => {
    fc.assert(
      fc.property(SitePathArb, fc.constantFrom(...SITE_ORIGINS), (value, origin) => {
        const path = safeReturnPath(value);

        expect(path).not.toBeNull();
        expect(page(path ?? "", origin)).toBe(page(value, origin));
      }),
    );
  });

  it("refuses an absolute or protocol-relative address, a backslash or a control character that names another host", () => {
    fc.assert(
      fc.property(LeavingSiteArb, (value) => {
        expect(safeReturnPath(value)).toBeNull();
      }),
    );
  });

  it("refuses nothing given", () => {
    expect(safeReturnPath(null)).toBeNull();
    expect(safeReturnPath(undefined)).toBeNull();
    expect(safeReturnPath("")).toBeNull();
  });
});

describe("postSignInPath", () => {
  it("is the dashboard for anything that is not a path on the site", () => {
    fc.assert(
      fc.property(LeavingSiteArb, (value) => {
        expect(postSignInPath(value)).toBe(routes.dashboard);
      }),
    );
    expect(postSignInPath(null)).toBe(routes.dashboard);
  });
});

describe("withReturnPath", () => {
  it("carries a page on the site in the link's next param, read back as the same page", () => {
    fc.assert(
      fc.property(
        SitePathArb,
        fc.constantFrom(routes.login, routes.resetPassword),
        (value, base) => {
          const url = new URL(withReturnPath(base, value), SITE_ORIGINS[0]);

          expect(url.pathname).toBe(base);
          expect(url.searchParams.get("next")).toBe(safeReturnPath(value));
        },
      ),
    );
  });

  it("adds the return path after a query the link already has", () => {
    const url = new URL(
      withReturnPath(`${routes.login}?email=a%40b.c`, "/account?x=1"),
      SITE_ORIGINS[0],
    );

    expect(url.searchParams.get("email")).toBe("a@b.c");
    expect(url.searchParams.get("next")).toBe("/account?x=1");
  });

  it("leaves the link as it is when the return path would leave the site", () => {
    fc.assert(
      fc.property(LeavingSiteArb, (value) => {
        expect(withReturnPath(routes.login, value)).toBe(routes.login);
      }),
    );
  });
});

describe("returnPathFromQuery", () => {
  it("carries a website to the setup, read back as the same address", () => {
    fc.assert(
      fc.property(AddressArb, (website) => {
        const path = returnPathFromQuery(queryOf({ website }));

        expect(new URL(path ?? "", SITE_ORIGINS[0]).pathname).toBe(routes.onboarding);
        expect(websiteInReturnPath(path)).toBe(website);
        expect(returnPathFromQuery(queryOf({ next: path ?? "" }))).toBe(path);
      }),
    );
  });

  it("goes to the page someone was sent back from, whatever website comes with it", () => {
    fc.assert(
      fc.property(SitePathArb, AddressArb, (next, website) => {
        expect(returnPathFromQuery(queryOf({ next, website }))).toBe(safeReturnPath(next));
      }),
    );
  });

  it("never leaves the site for an unsafe page, and still carries the website", () => {
    fc.assert(
      fc.property(LeavingSiteArb, AddressArb, (next, website) => {
        expect(returnPathFromQuery(queryOf({ next }))).toBeNull();
        expect(websiteInReturnPath(returnPathFromQuery(queryOf({ next, website })))).toBe(website);
      }),
    );
  });

  it("ignores a website that can't be public or makes the path too long", () => {
    const tooLongInPath = `acme.example/${"a".repeat(2030)}`;

    expect(websiteAddress(tooLongInPath)).toBe(tooLongInPath);

    for (const website of ["", "acme", "javascript:alert(1)", tooLongInPath]) {
      expect(returnPathFromQuery(queryOf({ website })), website).toBeNull();
    }
  });
});

describe("websiteInReturnPath", () => {
  it.each([
    null,
    "/onboarding",
    "/onboarding?website=acme",
    "/acme/leads?website=acme.example",
    "//evil.example/onboarding?website=acme.example",
  ])("finds none in %j", (path) => {
    expect(websiteInReturnPath(path)).toBeNull();
  });

  it("cleans the address of a hand-written path", () => {
    expect(websiteInReturnPath("/onboarding?website=https://Acme.example/%3Fref=x")).toBe(
      "acme.example",
    );
  });
});
