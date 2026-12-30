// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  ContentAccountDto,
  ContentDto,
  ContentNetwork,
  OrganizationDto,
} from "@huglead/shared/dtos";
import { createElement } from "react";
import { toast, Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeContentPage } from "../../src/components/content/FreeContentPage";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { buttonNamed, click, mount, unmountAll, wait } from "../support/dom";
import { createProductApi, ORGANIZATION_ID, refusal } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const PATH = "/acme/free-content";
const RETURN = "status=connected&platform=LINKEDIN&accountId=acc_1&state=s_1";
const CONFIRMATION = { accountId: "acc_1", state: "s_1" };
const MISSING_KEY = "Connecting isn't available yet. Huglead's AdaptlyPost key is missing.";
const FRAME: AppFrame = {
  attachTrigger: vi.fn(),
  collapsed: false,
  expanded: true,
  toggle: vi.fn(),
  toggleShortcut: undefined,
};
const ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "member",
};

function account(network: ContentNetwork, changes?: Partial<ContentAccountDto>): ContentAccountDto {
  return { id: `id-${network}`, name: `Ada on ${network}`, network, status: "active", ...changes };
}

interface Scene {
  accounts?: ContentAccountDto[];
  confirmed?: ContentAccountDto;
  connecting?: "available" | "unavailable";
  query?: string;
  refusals?: Response[];
}

async function open({
  accounts = [],
  confirmed,
  connecting = "available",
  query = "",
  refusals = [],
}: Scene = {}) {
  let stored = accounts;
  const change = (next: ContentAccountDto[]) => async () => {
    const refused = refusals.shift();
    stored = refused === undefined ? next : stored;
    return refused ?? null;
  };
  const content = async (): Promise<ContentDto> => ({
    status: "on",
    isOn: true,
    connecting,
    accounts: stored,
    draftCount: 0,
  });
  window.history.replaceState(null, "", `${PATH}?${query}`);
  const api = createProductApi(productFixture(), {
    "DELETE id-linkedin": change(accounts.filter(({ id }) => id !== "id-linkedin")),
    "GET content": content,
    "POST accounts": async () => refusals.shift() ?? { link: "https://login.test/start" },
    "POST confirm": change(confirmed === undefined ? accounts : [...accounts, confirmed]),
    "POST restore": change(accounts),
  });
  mount(
    createElement(
      api.Provider,
      null,
      createElement(
        AppFrameContext,
        { value: FRAME },
        createElement(ActiveOrganizationProvider, {
          children: [
            createElement(FreeContentPage, { key: "page" }),
            createElement(Toaster, { key: "toasts" }),
          ],
          organization: ORGANIZATION,
        }),
      ),
    ),
  );
  await wait(0);

  return api;
}

function dialog(): Element | null {
  return document.querySelector(':not([data-overlay-exiting]) > [role="dialog"]');
}

function rows(within: ParentNode | null = document): (string | null)[] {
  return [...(within?.querySelectorAll("ul > li") ?? [])].map(({ textContent }) => textContent);
}

function toasts(): (string | null)[] {
  return [...document.querySelectorAll("[data-sonner-toast] [data-title]")].map(
    ({ textContent }) => textContent,
  );
}

function problem(within: ParentNode | null = document): string | null {
  return within?.querySelector('[role="alert"]')?.textContent ?? null;
}

async function pickDisconnect(network: string): Promise<void> {
  click(buttonNamed(`${network} options`));
  await wait(time.ONE_SECOND);
  const item = document.querySelector<HTMLElement>('[role="menuitem"]');
  expect(item?.textContent).toBe("Disconnect");
  item?.click();
  await wait(time.ONE_SECOND);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  toast.dismiss();
  unmountAll();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("connecting an account", () => {
  it("goes to the login page, and offers nothing else on the way", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    const api = await open();

    expect(rows()).toEqual(["LinkedInConnect", "XConnect", "InstagramConnect"]);
    expect(document.body.textContent).not.toContain("Accounts");
    click(buttonNamed("Connect X"));
    await wait(0);

    expect(api.calls.at(-1)).toEqual({ body: { network: "x" }, name: "POST accounts" });
    expect(assign).toHaveBeenCalledExactlyOnceWith("https://login.test/start");
    expect(buttonNamed("Connect X").getAttribute("aria-busy")).toBe("true");
    expect(buttonNamed("Connect LinkedIn").disabled).toBe(true);
  });

  it("says that it didn't start, and can be tried again", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    await open({ refusals: [refusal(errors.SERVICE_UNAVAILABLE, httpStatus.SERVICE_UNAVAILABLE)] });

    click(buttonNamed("Connect LinkedIn"));
    await wait(0);

    expect(toasts()).toEqual(["Connecting LinkedIn didn't start. Try again."]);
    expect(assign).not.toHaveBeenCalled();
    expect(buttonNamed("Connect LinkedIn").disabled).toBe(false);
  });

  it("offers no button without Huglead's key, but still lets go of an account", async () => {
    await open({
      accounts: [account("linkedin", { status: "signed_out" })],
      connecting: "unavailable",
    });

    click(buttonNamed("Accounts"));
    expect(dialog()?.textContent).toContain(MISSING_KEY);
    expect(rows(dialog())).toEqual(["LinkedInSigned out", "X", "Instagram"]);
    expect(buttonNamed("LinkedIn options")).toBeDefined();
  });
});

describe("coming back from the login page", () => {
  it("cleans the address at once and shows the account's name in the dialog", async () => {
    const api = await open({ confirmed: account("linkedin"), query: `${RETURN}&story=1` });

    expect(window.location.href).toMatch(/\/acme\/free-content$/);
    await wait(time.ONE_SECOND);
    expect(api.calls.filter(({ name }) => name === "POST confirm")).toEqual([
      { body: CONFIRMATION, name: "POST confirm" },
    ]);
    expect(rows(dialog())).toEqual(["LinkedInAda on linkedin", "XConnect", "InstagramConnect"]);
    expect(problem()).toBeNull();

    click(buttonNamed("Close"));
    await wait(time.ONE_SECOND);
    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain("No posts yet");
  });

  it("tries again when the server fails, and at most three times", async () => {
    const failure = () => refusal("Down", httpStatus.SERVICE_UNAVAILABLE);
    const confirms = (api: Awaited<ReturnType<typeof open>>) =>
      api.names().filter((name) => name === "POST confirm");

    const works = await open({
      confirmed: account("linkedin"),
      query: RETURN,
      refusals: [failure(), failure(), failure()],
    });
    expect(problem()).toBeNull();
    await wait(time.ONE_MINUTE);
    expect(confirms(works)).toHaveLength(4);
    expect(rows(dialog())[0]).toBe("LinkedInAda on linkedin");
    unmountAll();

    const fails = await open({
      query: RETURN,
      refusals: [failure(), failure(), failure(), failure()],
    });
    await wait(time.ONE_MINUTE);
    expect(confirms(fails)).toHaveLength(4);
    expect(problem()).toBe("LinkedIn wasn't connected. Try again.");
  });

  it.each([
    [
      errors.CONFLICT,
      "LinkedIn wasn't connected. If another organization in Huglead uses this account, disconnect it there first.",
    ],
    [errors.CONNECT_AGAIN, "LinkedIn needs one more try. Connect it again."],
  ])("tells a refusal with %s above the rows, without another try", async (code, line) => {
    const api = await open({
      query: RETURN,
      refusals: [refusal(code, httpStatus.CONFLICT)],
    });

    await wait(time.ONE_MINUTE);
    expect(problem()).toBe(line);
    expect(dialog()).toBeNull();
    expect(api.names().filter((name) => name === "POST confirm")).toHaveLength(1);
  });

  it("never shows what the address says went wrong", async () => {
    const api = await open({
      query: "status=error&platform=TWITTER&error=cancelled&message=Call+this+number&state=s_1",
    });

    expect(window.location.search).toBe("");
    expect(problem()).toBe("X wasn't connected. Try again.");
    expect(document.body.textContent).not.toContain("Call this number");
    expect(api.names()).not.toContain("POST confirm");
  });

  it("tells a refusal in the dialog while another account is connected, until it is closed", async () => {
    await open({ accounts: [account("x")], query: "status=error&platform=LINKEDIN&state=s_1" });

    expect(problem(dialog())).toBe("LinkedIn wasn't connected. Try again.");
    click(buttonNamed("Close"));
    await wait(time.ONE_SECOND);
    click(buttonNamed("Accounts"));
    expect(rows(dialog())).toHaveLength(3);
    expect(problem(dialog())).toBeNull();
  });
});

describe("a connected account", () => {
  it("is taken away at once and comes back with Undo", async () => {
    const accounts = [account("linkedin"), account("x")];
    const api = await open({ accounts });
    click(buttonNamed("Accounts"));

    await pickDisconnect("LinkedIn");
    expect(rows(dialog())[0]).toBe("LinkedInConnect");
    expect(document.activeElement).toBe(buttonNamed("Connect LinkedIn"));
    expect(toasts()).toEqual(["LinkedIn disconnected"]);

    click(buttonNamed("Undo"));
    await wait(time.ONE_SECOND);
    expect(api.names().at(-2)).toBe("POST restore");
    expect(rows(dialog())[0]).toBe("LinkedInAda on linkedin");
  });

  it("stays when disconnecting fails, and the page says so", async () => {
    await open({
      accounts: [account("linkedin")],
      refusals: [refusal("Down", httpStatus.INTERNAL_SERVER_ERROR)],
    });
    click(buttonNamed("Accounts"));

    await pickDisconnect("LinkedIn");
    expect(rows(dialog())[0]).toBe("LinkedInAda on linkedin");
    expect(toasts()).toEqual(["LinkedIn wasn't disconnected. Try again."]);
  });

  it("asks for a new login once it is signed out, and can still be disconnected", async () => {
    vi.spyOn(window.location, "assign").mockReturnValue();
    const api = await open({ accounts: [account("linkedin", { status: "signed_out" })] });
    click(buttonNamed("Accounts"));

    expect(rows(dialog())[0]).toBe("LinkedInSigned outReconnect");
    expect(buttonNamed("LinkedIn options")).toBeDefined();
    click(buttonNamed("Reconnect LinkedIn"));
    await wait(0);
    expect(api.calls.at(-1)).toEqual({ body: { network: "linkedin" }, name: "POST accounts" });
  });
});
