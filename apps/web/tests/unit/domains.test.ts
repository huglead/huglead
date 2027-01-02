import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { DomainsOnDto, DomainState } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  domainChoices,
  domainRowView,
  domainsPollMs,
  domainsView,
  type DomainsView,
  isDomainLimitReached,
  isDomainTaken,
  takenDomain,
} from "../../src/lib/domains";

const NAME = "getacme.com";
const SUGGESTIONS = ["getacme.com", "useacme.com", "acmemail.com"];

function desk(changes: Partial<DomainsOnDto> = {}): DomainsOnDto {
  return {
    status: "on",
    company: "passed",
    domains: [],
    purchase: "open",
    site: "acme.com",
    ...changes,
  };
}

function domain(state: DomainState) {
  return { id: "0c9f3f58-3d5a-4b8e-9d0b-6f0c2a5b7e21", name: NAME, state };
}

describe("domainsView", () => {
  it.each<[string, DomainsOnDto, DomainsView]>([
    ["nothing yet", desk(), { canBuy: true, screen: "empty" }],
    ["a company nobody checked", desk({ company: "unchecked" }), { canBuy: true, screen: "empty" }],
    [
      "a company that waits for its check",
      desk({ company: "waiting" }),
      { canBuy: false, screen: "check" },
    ],
    [
      "no website",
      desk({ company: "no_website", site: null }),
      { canBuy: false, screen: "website" },
    ],
    [
      "a member while the company waits",
      desk({ company: "waiting", purchase: "admins_only" }),
      { canBuy: false, screen: "empty" },
    ],
    [
      "a domain in another organization",
      desk({ purchase: "used" }),
      { canBuy: false, screen: "empty" },
    ],
    [
      "a domain",
      desk({ company: "waiting", domains: [domain("registering")] }),
      { canBuy: false, screen: "domains" },
    ],
    [
      "an order nobody knows about",
      desk({ domains: [domain("checking")] }),
      { canBuy: false, screen: "domains" },
    ],
    ["a lost domain", desk({ domains: [domain("lost")] }), { canBuy: true, screen: "domains" }],
  ])("shows %s", (_what, domains, view) => {
    expect(domainsView(domains, true)).toEqual(view);
  });

  it("sells nothing after the plan ended", () => {
    expect(domainsView(desk(), false)).toEqual({ canBuy: false, screen: "empty" });
    expect(domainsView(desk({ domains: [domain("lost")] }), false)).toEqual({
      canBuy: false,
      screen: "domains",
    });
  });
});

it("says how each domain is", () => {
  expect(domainRowView(domain("yours"))).toEqual({ status: "No mailbox", title: NAME });
  expect(domainRowView(domain("registering"))).toEqual({ status: "No mailbox", title: NAME });
  expect(domainRowView(domain("checking"))).toEqual({
    status: "We're checking this purchase.",
    title: NAME,
  });
  expect(domainRowView(domain("lost"))).toEqual({
    status: null,
    title: "getacme.com couldn't be registered.",
  });
});

describe("domainChoices", () => {
  it("offers the suggestions until a name was looked for", () => {
    expect(domainChoices(SUGGESTIONS, undefined)).toEqual({ freeName: null, names: SUGGESTIONS });
  });

  it("puts a free name first, and leaves a taken one out", () => {
    const suggestions = ["useacme.com"];

    expect(domainChoices([], { asked: { isFree: true, name: NAME }, suggestions })).toEqual({
      freeName: NAME,
      names: [NAME, "useacme.com"],
    });
    expect(domainChoices([], { asked: { isFree: false, name: NAME }, suggestions })).toEqual({
      freeName: null,
      names: suggestions,
    });
    expect(takenDomain(NAME)).toBe("getacme.com is taken.");
  });
});

it("tells a taken name from a domain that is there already", () => {
  const taken = new ApiError(errors.DOMAIN_TAKEN, httpStatus.CONFLICT);
  const limit = new ApiError(errors.DOMAIN_LIMIT_REACHED, httpStatus.CONFLICT);

  expect([taken, limit, new Error("Down")].map(isDomainTaken)).toEqual([true, false, false]);
  expect([taken, limit, new Error("Down")].map(isDomainLimitReached)).toEqual([false, true, false]);
});

it("asks again only while an order or a company check is open", () => {
  expect(domainsPollMs(desk({ domains: [domain("checking")] }))).toBe(time.THIRTY_SECONDS);
  expect(domainsPollMs(desk({ domains: [domain("registering")] }))).toBe(time.THIRTY_SECONDS);
  expect(domainsPollMs(desk({ company: "waiting" }))).toBe(time.THIRTY_SECONDS);
  expect(domainsPollMs(desk({ domains: [domain("yours")] }))).toBe(false);
  expect(domainsPollMs({ status: "off" })).toBe(false);
  expect(domainsPollMs(undefined)).toBe(false);
});
