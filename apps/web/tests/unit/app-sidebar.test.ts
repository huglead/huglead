// @vitest-environment happy-dom
import { httpStatus, time } from "@huglead/shared/constants";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppBootSkeleton } from "../../src/components/layouts/AppBootSkeleton";
import { AppSidebar } from "../../src/components/shell/AppSidebar";
import { FakeContent } from "../support/content-api";
import { DESK_STORY } from "../support/content-fixture";
import { CONTENT_ORGANIZATION, mountContentPage } from "../support/content-page";
import { mount, unmountAll, wait } from "../support/dom";
import { refusal, type Answer } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", async () => (await import("../support/navigation")).navigation);

const HOME = ["Campaigns", "Leads", "News", "Social posts"];

function openSidebar(
  answers: Readonly<Record<string, Answer>>,
  organization: Partial<OrganizationDto> = {},
) {
  const activeOrganization = { ...CONTENT_ORGANIZATION, ...organization };

  return mountContentPage(
    () =>
      createElement(AppSidebar, {
        activeOrganization,
        collapsed: false,
        mobileOpen: false,
        onNavigate: vi.fn(),
        ref: null,
        updateCards: [],
      }),
    answers,
    activeOrganization,
  );
}

function groups(): string[][] {
  return [...document.querySelectorAll("nav [role=group]")].map((group) =>
    [...group.querySelectorAll("a")].map(({ textContent }) => textContent),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/acme");
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("news and social posts in the sidebar", () => {
  it("are there before anything is asked, and only the number of drafts comes later", async () => {
    const content = new FakeContent();
    content.add(DESK_STORY, { x: "Remind them twice." });
    const api = openSidebar(content.answers);
    expect(api.names()).not.toContain("GET content");
    expect(groups()[0]).toEqual(HOME);

    await wait(time.ONE_SECOND);
    expect(api.names()).toContain("GET content");
    await wait(time.ONE_SECOND);
    expect(groups()[0]).toEqual([...HOME.slice(0, -1), "Social posts1 draft"]);
  });

  it("stay without a number when it can't be loaded", async () => {
    const api = openSidebar({
      "GET content": async () => refusal("Down", httpStatus.BAD_GATEWAY),
    });

    await wait(time.ONE_MINUTE);
    expect(api.names()).toContain("GET content");
    expect(groups()[0]).toEqual(HOME);
  });

  it("aren't there before the setup is finished, and nothing is asked about them", async () => {
    const api = openSidebar(new FakeContent().answers, {
      accessState: "restricted",
      onboardingRequired: true,
      viewerRole: "owner",
    });

    await wait(time.ONE_SECOND);
    expect(groups()[0]).toEqual(["Leads"]);
    expect(api.names()).toContain("GET sending");
    expect(api.names()).not.toContain("GET content");
  });
});

it("has as many rows as the skeleton shown before it", () => {
  openSidebar(new FakeContent().answers);
  const rows = groups().map(({ length }) => length);
  unmountAll();

  mount(createElement(AppBootSkeleton));
  const [, list] = document.querySelectorAll("aside > div");
  const skeletonRows = [...(list?.children ?? [])].map((group) => group.children.length - 1);

  expect(skeletonRows).toEqual(rows);
});
