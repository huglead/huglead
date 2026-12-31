import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "../../src/proxy";

const ORIGIN = "https://huglead.com";
const CONTENT = "/acme/free-content";
const CONTENT_RETURN = `${CONTENT}?state=s_1&status=connected&platform=LINKEDIN&accountId=acc_1`;
const SENDING_RETURN = "/acme/settings/sending?account_id=acc_1&state=s_1";

function answerTo(address: string, isSignedIn: boolean) {
  const headers = isSignedIn ? { cookie: "better-auth.session_token=token" } : undefined;
  const response = proxy(new NextRequest(`${ORIGIN}${address}`, { headers }));

  return {
    goesTo: response.headers.get("location"),
    shows: response.headers.get("x-middleware-rewrite"),
  };
}

describe("coming back from a login without a session cookie", () => {
  it("asks to sign in and drops the login, for Free content only", () => {
    const missing = { goesTo: null, shows: `${ORIGIN}/404/not-found` };

    expect(answerTo(CONTENT_RETURN, false)).toEqual({
      goesTo: `${ORIGIN}/login?next=${encodeURIComponent(CONTENT)}`,
      shows: null,
    });
    expect(answerTo(CONTENT, false)).toEqual(missing);
    expect(answerTo(SENDING_RETURN, false)).toEqual(missing);
    expect(answerTo(CONTENT_RETURN.replace("acme", "a--b"), false)).toEqual(missing);
  });

  it.each([CONTENT_RETURN, SENDING_RETURN])("leaves %s alone with a cookie", (address) => {
    expect(answerTo(address, true)).toEqual({ goesTo: null, shows: null });
  });
});

describe("coming back from a login that failed", () => {
  it.each(["sending", "sequence"])("keeps somebody else's account out of %s", (page) => {
    const address = `/acme/settings/${page}?campaign=c_1&error_type=refused&error_detail=acc_2`;

    expect(answerTo(address, true).goesTo).toBe(
      `${ORIGIN}/acme/settings/${page}?campaign=c_1&error_type=refused`,
    );
  });
});
