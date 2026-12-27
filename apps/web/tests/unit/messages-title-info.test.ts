// @vitest-environment happy-dom
import type { MessageStyleDto, OrganizationDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessagesTitleInfo } from "../../src/components/organizations/messages/MessagesTitleInfo";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { mount, unmountAll, wait } from "../support/dom";
import { createProductApi, ORGANIZATION_ID } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const OWNED: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "owner",
};
const STYLE: MessageStyleDto = {
  checkedLeads: 144,
  knownFor: { company: 84, first_name: 144, job_title: 0, last_name: 144, sender_name: 144 },
  mode: "template",
  senderName: "Ada Lovelace",
  subject: null,
  text: "Hi {first_name}",
  unsentLeads: 144,
  unwrittenLeads: 0,
};

async function openTitle(organization: OrganizationDto) {
  const api = createProductApi(productFixture({ status: "ready" }), {
    "GET messages": () => Promise.resolve(STYLE),
  });
  const title = createElement(ActiveOrganizationProvider, {
    children: createElement(MessagesTitleInfo),
    organization,
  });
  mount(createElement(api.Provider, null, title));
  await wait(1);

  return api;
}

function icon(): HTMLElement | null {
  return document.querySelector('[aria-label="About Messages"]');
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("MessagesTitleInfo", () => {
  it("says how many leads a change reaches right now", async () => {
    await openTitle(OWNED);

    act(() => icon()?.click());
    await wait(1);

    expect(document.body.textContent).toContain("the message of 144 unsent leads right away");
  });

  it.each([
    ["no plan is active", { accessState: "restricted" }],
    ["the viewer can't change it", { viewerRole: "member" }],
  ] as const)("shows nothing and asks for nothing while %s", async (_case, change) => {
    const api = await openTitle({ ...OWNED, ...change });

    expect(icon()).toBeNull();
    expect(api.names()).toEqual([]);
  });
});
