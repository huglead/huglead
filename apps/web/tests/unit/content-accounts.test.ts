import { errors, httpStatus } from "@huglead/shared/constants";
import type { ContentAccountDto, ContentDto, ContentNetwork } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  contentPlaces,
  contentReturnProblem,
  contentStartProblem,
  disconnectedLine,
  signedOutNetwork,
  withoutContentAccount,
} from "../../src/lib/content-accounts";

function account(network: ContentNetwork): ContentAccountDto {
  return { id: `id-${network}`, name: null, network, status: "active" };
}

describe("contentPlaces", () => {
  it("lists every network in the same order, connected or not", () => {
    const x = account("x");

    expect(contentPlaces([x])).toEqual([
      { account: null, network: "linkedin" },
      { account: x, network: "x" },
    ]);
  });
});

describe("withoutContentAccount", () => {
  it("takes out one account and leaves the rest as it is", () => {
    const content: ContentDto = {
      status: "on",
      isOn: true,
      connecting: "available",
      accounts: [account("linkedin"), account("x")],
      draftCount: 3,
    };

    expect(withoutContentAccount(content, "id-linkedin")).toEqual({
      ...content,
      accounts: [account("x")],
    });
    expect(withoutContentAccount({ status: "off" }, "id-x")).toEqual({ status: "off" });
    expect(withoutContentAccount(undefined, "id-x")).toBeUndefined();
  });
});

describe("contentStartProblem", () => {
  it.each([
    [new ApiError(errors.CONFLICT, httpStatus.CONFLICT), "LinkedIn is already connected."],
    [
      new ApiError(errors.SERVICE_UNAVAILABLE, httpStatus.SERVICE_UNAVAILABLE),
      "Connecting LinkedIn didn't start. Try again.",
    ],
    [new TypeError("Failed to fetch"), "Connecting LinkedIn didn't start. Try again."],
  ])("says why connecting didn't start after %s", (err, problem) => {
    expect(contentStartProblem(err, "linkedin")).toBe(problem);
  });
});

describe("contentReturnProblem", () => {
  it.each([
    [
      new ApiError(errors.CONFLICT, httpStatus.CONFLICT),
      "X wasn't connected. If another organization in Huglead uses this account, disconnect it there first.",
    ],
    [
      new ApiError(errors.CONNECT_AGAIN, httpStatus.CONFLICT),
      "X needs one more try. Connect it again.",
    ],
    [new ApiError(errors.NOT_FOUND, httpStatus.NOT_FOUND), "X wasn't connected. Try again."],
    [new TypeError("Failed to fetch"), "X wasn't connected. Try again."],
    [null, "X wasn't connected. Try again."],
  ])("says what to do after %s", (err, problem) => {
    expect(contentReturnProblem(err, "x")).toBe(problem);
  });

  it("names no network when the address didn't say which one it was", () => {
    expect(contentReturnProblem(null, null)).toBe("The account wasn't connected. Try again.");
  });
});

describe("signedOutNetwork", () => {
  it("is the first one that needs a new login", () => {
    const signedOut = { ...account("x"), status: "signed_out" as const };

    expect(signedOutNetwork([account("linkedin"), signedOut])).toBe("x");
    expect(signedOutNetwork([account("linkedin")])).toBeNull();
  });
});

describe("disconnectedLine", () => {
  it.each([
    [0, "X disconnected"],
    [1, "X disconnected. 1 scheduled post won't go there"],
    [7, "X disconnected. 7 scheduled posts won't go there"],
  ])("with %i scheduled posts is %j", (scheduledPosts, line) => {
    expect(disconnectedLine("x", scheduledPosts)).toBe(line);
  });
});
