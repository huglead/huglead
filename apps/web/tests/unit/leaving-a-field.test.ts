// @vitest-environment happy-dom
import type { CampaignDto, OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { act, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisplayNameForm } from "../../src/components/account/DisplayNameForm";
import { GoalsForm } from "../../src/components/organizations/goals/GoalsForm";
import { OrganizationWebsiteForm } from "../../src/components/organizations/OrganizationWebsiteForm";
import { CompanyProfileForm } from "../../src/components/organizations/profile/CompanyProfileForm";
import { updateUser } from "../../src/lib/auth-client";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import {
  clickWithMouse,
  labelledInput,
  leaveWindow,
  mount,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import {
  createProductApi,
  ORGANIZATION_ID,
  storeChanges,
  useStoredCampaign,
  useStoredProduct,
} from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock(import("../../src/lib/auth-client"), () => ({ updateUser: vi.fn() }));
vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "owner",
};

const PRODUCT = productFixture({ name: "Acme", painPoints: [], status: "ready" });

const PAIN_POINTS = "Your customers' pain points";

const SECTION = { canManage: true, isLapsed: false, organizationId: ORGANIZATION_ID };

const PRODUCT_FIELDS: Record<string, (product: ProductDto, campaign: CampaignDto) => ReactNode> = {
  "Company name": (product) => createElement(CompanyProfileForm, { ...SECTION, product }),
  Website: (product) =>
    createElement(OrganizationWebsiteForm, { organizationId: ORGANIZATION_ID, product }),
  [PAIN_POINTS]: (product, campaign) =>
    createElement(GoalsForm, {
      ...SECTION,
      campaign,
      hasSeveralCampaigns: false,
      page: { href: "/acme/settings/goals", name: "Goals" },
      product,
    }),
};

const LABELS = ["Display name", ...Object.keys(PRODUCT_FIELDS)];

interface PageProps {
  label: string;
}

function Page({ label }: Readonly<PageProps>) {
  const product = useStoredProduct();
  const campaign = useStoredCampaign();

  return product === null || campaign === null ? null : PRODUCT_FIELDS[label]?.(product, campaign);
}

function openPageOf(label: string): () => number {
  if (label === "Display name") {
    vi.mocked(updateUser).mockResolvedValue({ data: null, error: null } as Awaited<
      ReturnType<typeof updateUser>
    >);
    mount(createElement(DisplayNameForm, { initialName: "Ann" }));

    return () => vi.mocked(updateUser).mock.calls.length;
  }

  const api = createProductApi(PRODUCT, { "PATCH product": storeChanges });
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(Page, { label }),
    organization: ORGANIZATION,
  });
  mount(createElement(api.Provider, null, page));

  return () => api.saves().length;
}

function outsideButton(onClick?: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.addEventListener("click", () => onClick?.(button));
  document.body.append(button);

  return button;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe.each(LABELS)("leaving %s", (label) => {
  it.each([
    [
      "for a button that goes away",
      () => clickWithMouse(outsideButton((button) => button.remove())),
    ],
    ["for the space around it", () => clickWithMouse(document.body)],
    ["with the Tab key", () => act(() => outsideButton().focus())],
    ["for another window", leaveWindow],
  ])("saves it once %s", async (_way, leave) => {
    const saves = openPageOf(label);
    typeInto(labelledInput(label), "Acme.example");
    expect(saves()).toBe(0);

    await leave();
    await wait(0);

    expect(saves()).toBe(1);
  });
});

describe.each(LABELS.filter((label) => label !== PAIN_POINTS))("the label of %s", (label) => {
  it("only passes the focus on, so a click on it is not leaving", async () => {
    const saves = openPageOf(label);
    const input = labelledInput(label);
    typeInto(input, "Acme.example");

    await clickWithMouse(input.labels?.[0] ?? input);

    expect(document.activeElement).toBe(input);
    expect(saves()).toBe(0);
  });
});
