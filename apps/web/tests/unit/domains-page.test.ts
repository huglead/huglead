// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  DomainDto,
  DomainSearchDto,
  DomainsOnDto,
  DomainState,
  OrganizationDto,
} from "@huglead/shared/dtos";
import { act, createElement, Fragment } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DomainsPage } from "../../src/components/organizations/domains/DomainsPage";
import { SessionViewerContext } from "../../src/hooks/useSessionUser";
import { useUpdateProduct } from "../../src/hooks/useUpdateProduct";
import {
  changes,
  CONTENT_ORGANIZATION,
  dialogText,
  mountContentPage,
  openDialog,
  shownToasts,
} from "../support/content-page";
import {
  buttonNamed,
  chooseRadio,
  click,
  inputNamed,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { ORGANIZATION_ID, refusal, storeChanges, type Answer } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", async () => (await import("../support/navigation")).navigation);

const LOGIN = "ada@gmail.com";
const SUGGESTIONS = ["getacme.com", "useacme.com", "acmemail.com"];
const SEARCH = "Search for a domain";

let saveWebsite: (website: string) => Promise<unknown>;

function WebsiteSaver() {
  const { mutateAsync } = useUpdateProduct();
  saveWebsite = (website) => mutateAsync({ changes: { website }, organizationId: ORGANIZATION_ID });

  return null;
}

function domain(name: string, state: DomainState = "yours"): DomainDto {
  return { id: "3f0f3c1e-5b1c-4a53-9f0c-2f1e7a9d4b10", name, state };
}

function open(
  desk: Partial<DomainsOnDto> = {},
  answers: Readonly<Record<string, Answer>> = {},
  organization: Partial<OrganizationDto> = {},
) {
  const stored: DomainsOnDto = {
    status: "on",
    company: "passed",
    domains: [],
    purchase: "open",
    site: "acme.com",
    ...desk,
  };
  const user = { createdAt: new Date(), email: LOGIN, id: "user-1", image: null, name: "Ada" };
  const api = mountContentPage(
    () =>
      createElement(
        SessionViewerContext,
        { value: { signOut: () => Promise.resolve(), user } },
        createElement(Fragment, null, createElement(WebsiteSaver), createElement(DomainsPage)),
      ),
    {
      "GET domains": async () => ({ ...stored }),
      "GET search": async (): Promise<DomainSearchDto> => ({
        asked: null,
        suggestions: SUGGESTIONS,
      }),
      ...answers,
    },
    { ...CONTENT_ORGANIZATION, viewerRole: "owner", ...organization },
  );

  return { api, stored };
}

async function openBuying(answers: Readonly<Record<string, Answer>> = {}) {
  const opened = open({}, answers);
  await wait(time.ONE_SECOND);
  click(buttonNamed("Buy domain"));
  await wait(time.ONE_SECOND);

  return opened;
}

function choices(): [name: string | null, isChosen: boolean][] {
  return [...document.querySelectorAll('[role="radio"]')].map((radio) => [
    radio.textContent,
    radio.getAttribute("aria-checked") === "true",
  ]);
}

function buyButton(): HTMLButtonElement {
  return buttonNamed("Buy domain", openDialog() ?? document);
}

async function searchFor(name: string): Promise<void> {
  typeInto(inputNamed(SEARCH), name);
  click(buttonNamed("Search"));
  await wait(time.ONE_SECOND);
}

function pageText(): string {
  return document.body.textContent;
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/acme/settings/domains");
});

afterEach(() => {
  toast.dismiss();
  unmountAll();
  vi.useRealTimers();
});

describe("buying a domain", () => {
  it("offers three names with the first one chosen, and shows the one that was bought", async () => {
    const { api, stored } = await openBuying({
      "POST domains": async () => {
        stored.domains = [domain("useacme.com", "registering")];
        return domain("useacme.com", "registering");
      },
    });
    expect(choices()).toEqual([
      ["getacme.com", true],
      ["useacme.com", false],
      ["acmemail.com", false],
    ]);

    chooseRadio("useacme.com");
    click(buyButton());
    await wait(time.ONE_SECOND);

    expect(changes(api)).toEqual([{ body: { name: "useacme.com" }, name: "POST domains" }]);
    expect(shownToasts()).toEqual(["useacme.com is yours"]);
    expect(openDialog()).toBeNull();
    expect(document.querySelector("li")?.textContent).toBe("useacme.comNo mailbox");
    expect(document.activeElement?.textContent).toContain("Your domains");
    expect(document.querySelector("li button")).toBeNull();
  });

  it("chooses a free name that was looked for, and none when it is taken", async () => {
    const asked = vi.fn<(name: string | null) => void>();
    await openBuying({
      "GET search": async (_body, search): Promise<DomainSearchDto> => {
        const name = search.get("name");
        asked(name);
        return {
          asked: name === null ? null : { isFree: name !== "acme.com", name },
          suggestions: SUGGESTIONS,
        };
      },
    });

    await searchFor("HelloAcme");
    expect(choices()).toEqual([
      ["helloacme.comAvailable", true],
      ...SUGGESTIONS.map((name) => [name, false]),
    ]);

    await searchFor("acme.com");
    expect(dialogText()).toContain("acme.com is taken.");
    expect(choices()).toEqual(SUGGESTIONS.map((name) => [name, false]));
    expect(buyButton().disabled).toBe(true);

    chooseRadio("acmemail.com");
    expect(buyButton().disabled).toBe(false);
    expect(asked.mock.calls.flat()).toEqual([null, "helloacme.com", "acme.com"]);
  });

  it("can't buy a free name that left the list when the next search failed", async () => {
    await openBuying({
      "GET search": async (_body, search) => {
        const name = search.get("name");
        return name === "bolt.com"
          ? refusal(errors.TOO_MANY_REQUESTS, httpStatus.TOO_MANY_REQUESTS)
          : { asked: name === null ? null : { isFree: true, name }, suggestions: SUGGESTIONS };
      },
    });

    await searchFor("helloacme");
    expect(buyButton().disabled).toBe(false);

    await searchFor("bolt");
    expect(dialogText()).toContain("Wait a minute, then try again.");
    expect(choices()).toEqual(SUGGESTIONS.map((name) => [name, false]));
    expect(buyButton().disabled).toBe(true);
  });

  it("says what is wrong with a name without asking for it", async () => {
    const { api } = await openBuying();
    const before = api.names().length;

    for (const [name, error] of [
      ["acme.io", "Only .com domains work here."],
      ["my acme", "Use letters, numbers and hyphens."],
    ] as const) {
      await searchFor(name);
      expect(dialogText()).toContain(error);
      expect(inputNamed(SEARCH)).toBe(document.activeElement);
    }

    await searchFor("  ");
    expect(dialogText()).not.toContain("Use letters");
    expect(api.names()).toHaveLength(before);
  });

  it("offers others when the name was bought by somebody else meanwhile", async () => {
    await openBuying({
      "GET search": async (_body, search): Promise<DomainSearchDto> => {
        const name = search.get("name");
        return {
          asked: name === null ? null : { isFree: false, name },
          suggestions: name === null ? SUGGESTIONS : ["hiacme.com"],
        };
      },
      "POST domains": async () => refusal(errors.DOMAIN_TAKEN, httpStatus.CONFLICT),
    });

    click(buyButton());
    await wait(time.ONE_SECOND);

    expect(dialogText()).toContain("getacme.com is taken.");
    expect(choices()).toEqual([["hiacme.com", false]]);
  });

  it("says that it can't be bought now, and keeps the dialog open", async () => {
    await openBuying({
      "POST domains": async () =>
        refusal(errors.SERVICE_UNAVAILABLE, httpStatus.SERVICE_UNAVAILABLE),
    });

    click(buyButton());
    await wait(time.ONE_SECOND);

    expect(dialogText()).toContain("You can't buy a domain right now. Try again later.");
    expect(buyButton().disabled).toBe(false);
  });

  it("says the same when no names can be loaded", async () => {
    await openBuying({
      "GET search": async () => refusal(errors.SERVICE_UNAVAILABLE, httpStatus.SERVICE_UNAVAILABLE),
    });

    expect(choices()).toEqual([]);
    expect(dialogText()).toContain("You can't buy a domain right now. Try again later.");
    expect(buyButton().disabled).toBe(true);
  });

  it("closes when somebody else bought one for the organization", async () => {
    const { stored } = await openBuying({
      "POST domains": async () => {
        stored.domains = [domain("acmemail.com")];
        return refusal(errors.DOMAIN_LIMIT_REACHED, httpStatus.CONFLICT);
      },
    });

    click(buyButton());
    await wait(time.ONE_SECOND);

    expect(openDialog()).toBeNull();
    expect(pageText()).toContain("acmemail.com");
    expect(shownToasts()).toEqual(["Your organization has a domain already."]);
  });
});

describe("the domain", () => {
  it("is checked until the order is known, without a word that it is theirs", async () => {
    const { stored } = await openBuying({
      "POST domains": async () => {
        stored.domains = [domain("getacme.com", "checking")];
        return domain("getacme.com", "checking");
      },
    });

    click(buyButton());
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain("We're checking this purchase.");
    expect(shownToasts()).toEqual([]);

    stored.domains = [domain("getacme.com", "registering")];
    await wait(time.THIRTY_SECONDS);
    expect(pageText()).toContain("No mailbox");

    stored.domains = [domain("getacme.com", "lost")];
    await wait(time.THIRTY_SECONDS);
    expect(pageText()).toContain("getacme.com couldn't be registered.");
  });

  it("can be bought again after it was lost", async () => {
    open({ domains: [domain("getacme.com", "lost")] });
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain("getacme.com couldn't be registered.");

    click(buttonNamed("Buy domain"));
    await wait(time.ONE_SECOND);
    expect(choices()).toHaveLength(SUGGESTIONS.length);
  });
});

describe("who can buy", () => {
  it("has the company checked first when the login email is from elsewhere", async () => {
    const { api, stored } = open(
      { company: "unchecked" },
      {
        "POST company-check": async () => {
          stored.company = "waiting";
          return {};
        },
      },
    );
    await wait(time.ONE_SECOND);
    click(buttonNamed("Buy domain"));
    await wait(time.ONE_SECOND);

    expect(changes(api).map(({ name }) => name)).toEqual(["POST company-check"]);
    expect(pageText()).toContain("We need to check your company");
    expect(pageText()).toContain(`You log in with ${LOGIN}, but your website is acme.com.`);
    expect(document.activeElement?.textContent).toContain("We need to check your company");

    stored.company = "passed";
    await wait(time.THIRTY_SECONDS);
    click(buttonNamed("Buy domain"));
    expect(openDialog()).not.toBeNull();
  });

  it.each<[string, Partial<DomainsOnDto>, string]>([
    ["a member", { purchase: "admins_only" }, "An owner or admin can buy one."],
    ["somebody who has one elsewhere", { purchase: "used" }, "in another organization"],
    ["an organization without a website", { company: "no_website" }, "We need your website first"],
  ])("isn't %s, who reads why", async (_who, desk, reason) => {
    open(desk);
    await wait(time.ONE_SECOND);

    expect(pageText()).toContain(reason);
    expect(() => buttonNamed("Buy domain")).toThrow("No button");
  });

  it("isn't asked for the website any more once it is saved", async () => {
    const { stored } = open(
      { company: "no_website", site: null },
      {
        "PATCH product": async (...call) => {
          Object.assign(stored, { company: "passed", site: "acme.com" });
          return storeChanges(...call);
        },
      },
    );
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain("We need your website first");

    await act(async () => saveWebsite("https://acme.com"));
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain("No domains yet");
  });

  it("is nobody while mailboxes aren't available", async () => {
    open({}, { "GET domains": async () => ({ status: "unavailable" }) });
    await wait(time.ONE_SECOND);

    expect(pageText()).toContain("Mailboxes aren't available yet");
  });
});
