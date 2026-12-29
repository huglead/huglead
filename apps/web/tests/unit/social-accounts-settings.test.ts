// @vitest-environment happy-dom
import type { OwnAccountName, ProductDto, XAccountsNotFoundDto } from "@huglead/shared/dtos";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SocialAccountsForm } from "../../src/components/organizations/accounts/SocialAccountsForm";
import { buttonNamed, mount, typeInto, unmountAll, until } from "../support/dom";
import { createProductApi, ORGANIZATION_ID, useStoredProduct } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const PAGE = "https://linkedin.com/company/acme";
const FOUND = {
  companyLinkedinUrl: PAGE,
  companyXHandle: "acme",
  personalLinkedinUrl: null,
  personalXHandle: null,
};

const NOT_FOUND = "We couldn't find this account on X. Check the spelling.";

const NAMES: readonly OwnAccountName[] = [
  "companyLinkedinUrl",
  "companyXHandle",
  "personalLinkedinUrl",
  "personalXHandle",
];

type OwnAccounts = ProductDto["ownAccounts"];

interface OpenOptions {
  isLapsed?: boolean;
  notFound?: readonly string[];
}

const READ_NOT_FOUND = "GET x-accounts-not-found";

function Settings({ isLapsed }: Readonly<{ isLapsed: boolean }>) {
  const product = useStoredProduct();

  return product === null
    ? null
    : createElement(SocialAccountsForm, {
        canManage: true,
        isLapsed,
        organizationId: ORGANIZATION_ID,
        product,
      });
}

function openSettings(
  ownAccounts: OwnAccounts,
  { isLapsed = false, notFound = [] }: OpenOptions = {},
) {
  const product = productFixture({ ownAccounts, status: "ready" });
  const answer: XAccountsNotFoundDto = { own: [...notFound], competitors: [] };
  const api = createProductApi(product, {
    [READ_NOT_FOUND]: async () => answer,
    "PATCH product": async (body) => {
      const { ownAccounts: saved = {} } = UpdateProductBodySchema.parse(body);
      const isConfirmed = (name: OwnAccountName) =>
        saved[name] === undefined ? ownAccounts.confirmed.includes(name) : saved[name] !== null;

      return {
        ...product,
        ownAccounts: {
          ...ownAccounts,
          ...saved,
          confirmed: NAMES.filter(isConfirmed),
        },
      };
    },
  });
  mount(createElement(api.Provider, null, createElement(Settings, { isLapsed })));

  return {
    ...api,
    reads: () => api.names().filter((name) => name === READ_NOT_FOUND).length,
    sent: () => api.calls.filter(({ name }) => name !== READ_NOT_FOUND),
  };
}

function problemOf(name: string): string | null | undefined {
  const errorId = field(name).getAttribute("aria-describedby") ?? "";
  return document.getElementById(errorId)?.textContent;
}

function field(name: string): HTMLInputElement {
  const found = document.getElementById(`company-${name}`);

  if (!(found instanceof HTMLInputElement)) {
    throw new Error(`No field "${name}"`);
  }

  return found;
}

async function press(name: string): Promise<void> {
  await act(async () => {
    buttonNamed(name).click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function pageText(): string {
  return document.body.textContent;
}

afterEach(unmountAll);

describe("SocialAccountsForm", () => {
  it.each([
    ["Company LinkedIn", "up to 50 followers a month"],
    ["Company X", "new followers"],
    ["Your LinkedIn", "on your posts"],
    ["Your X", "new followers"],
  ])(
    "says what Huglead reads from %s only behind the icon next to its name",
    async (label, text) => {
      openSettings({ ...FOUND, confirmed: [] });
      expect(pageText()).not.toContain("Huglead reads the");
      expect(pageText()).not.toContain(text);
      const name = [...document.querySelectorAll("label")].find(
        ({ textContent }) => textContent === label,
      );

      await act(async () => {
        name?.parentElement?.parentElement
          ?.querySelector<HTMLElement>(`[aria-label="About ${label}"]`)
          ?.click();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      expect(pageText()).toContain(text);
      expect(document.activeElement, "the field is not entered").not.toBe(name?.control);
    },
  );

  it("offers what the website links to, and confirms it only with a save", async () => {
    const api = openSettings({ ...FOUND, confirmed: [] });
    expect(field("companyLinkedinUrl").value).toBe("");
    expect(pageText()).toContain("linkedin.com/company/acme and @acme");
    expect(buttonNamed("Save").disabled).toBe(true);

    await press("Fill in");

    expect(field("companyLinkedinUrl").value).toBe("linkedin.com/company/acme");
    expect(pageText()).not.toContain("Not confirmed yet");
    expect(api.sent()).toEqual([]);

    await press("Save");

    expect(api.sent()).toEqual([
      {
        body: { ownAccounts: { companyLinkedinUrl: PAGE, companyXHandle: "acme" } },
        name: "PATCH product",
      },
    ]);
    await act(() => vi.waitFor(() => expect(buttonNamed("Save").disabled).toBe(true)));
    expect(pageText()).not.toContain("Not confirmed yet");
  });

  it("removes one account and keeps the others", async () => {
    const api = openSettings({ ...FOUND, confirmed: ["companyLinkedinUrl", "companyXHandle"] });
    typeInto(field("companyXHandle"), " ");

    await press("Save");

    expect(api.sent()).toEqual([
      { body: { ownAccounts: { companyXHandle: null } }, name: "PATCH product" },
    ]);
  });

  it("saves what was typed, and leaves the found accounts as they are", async () => {
    const api = openSettings({ ...FOUND, confirmed: [] });
    typeInto(field("companyXHandle"), "acmehq");
    expect(pageText()).toContain("Not confirmed yet: linkedin.com/company/acme.");

    await press("Save");

    expect(api.sent()).toEqual([
      { body: { ownAccounts: { companyXHandle: "acmehq" } }, name: "PATCH product" },
    ]);
    expect(pageText()).toContain("Not confirmed yet: linkedin.com/company/acme.");
  });

  it("points at an address of the wrong kind and saves nothing", async () => {
    const api = openSettings({ ...FOUND, confirmed: [] });
    typeInto(field("personalLinkedinUrl"), PAGE);

    await press("Save");

    expect(pageText()).toContain("Use a profile");
    expect(api.sent()).toEqual([]);
  });

  it("says under the field that X doesn't know the account, until the handle is changed", async () => {
    openSettings(
      { ...FOUND, companyXHandle: "Acme_HQ", confirmed: ["companyXHandle"] },
      { notFound: ["acme_hq"] },
    );
    await until(() => expect(problemOf("companyXHandle")).toBe(NOT_FOUND));
    expect(problemOf("personalXHandle")).toBeUndefined();

    typeInto(field("companyXHandle"), "acme");
    expect(pageText()).not.toContain(NOT_FOUND);
    typeInto(field("companyXHandle"), "@acme_hq");
    expect(pageText()).toContain(NOT_FOUND);
  });

  it("saves other accounts next to one that wasn't found, and asks again after it", async () => {
    const api = openSettings({ ...FOUND, confirmed: ["companyXHandle"] }, { notFound: ["acme"] });
    await until(() => expect(pageText()).toContain(NOT_FOUND));
    expect(api.reads()).toBe(1);
    typeInto(field("personalXHandle"), "robin_example");

    await press("Save");

    expect(api.sent()).toEqual([
      { body: { ownAccounts: { personalXHandle: "robin_example" } }, name: "PATCH product" },
    ]);
    await until(() => expect(api.reads()).toBe(2));
  });

  it("asks nothing for an organization without access", async () => {
    const api = openSettings(
      { ...FOUND, confirmed: ["companyXHandle"] },
      { isLapsed: true, notFound: ["acme"] },
    );

    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));

    expect(api.reads()).toBe(0);
    expect(pageText()).not.toContain(NOT_FOUND);
  });
});
