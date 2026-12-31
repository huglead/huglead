import { time } from "@huglead/shared/constants";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { act, createElement, type ComponentType } from "react";
import { Toaster } from "sonner";
import { vi } from "vitest";
import { FreeContentPage } from "../../src/components/content/FreeContentPage";
import { NewsPage } from "../../src/components/content/NewsPage";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import type { FakeContent } from "./content-api";
import { buttonNamed, click, mount, typeInto, wait } from "./dom";
import { createProductApi, ORGANIZATION_ID, type Answer } from "./product-api";
import { productFixture } from "./product-fixture";

export const NEXT_POLL_MS = 3 * time.ONE_SECOND;

export const AUTOSAVE_MS = 5 * time.ONE_SECOND;

type Api = ReturnType<typeof createProductApi>;

const ROUTER: NextRouter = {
  asPath: "",
  back: vi.fn(),
  basePath: "",
  beforePopState: vi.fn(),
  events: { emit: vi.fn(), off: vi.fn(), on: vi.fn() },
  forward: vi.fn(),
  isFallback: false,
  isLocaleDomain: false,
  isPreview: false,
  isReady: true,
  pathname: "",
  prefetch: vi.fn(),
  push: vi.fn(),
  query: {},
  reload: vi.fn(),
  replace: vi.fn(),
  route: "",
};

const FRAME: AppFrame = {
  attachTrigger: vi.fn(),
  collapsed: false,
  expanded: true,
  toggle: vi.fn(),
  toggleShortcut: undefined,
};

export const CONTENT_ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "member",
};

export function mountContentPage(
  page: ComponentType,
  answers: Readonly<Record<string, Answer>>,
  organization: OrganizationDto = CONTENT_ORGANIZATION,
): Api {
  const api = createProductApi(productFixture(), answers);
  mount(
    createElement(
      api.Provider,
      null,
      createElement(
        RouterContext,
        { value: ROUTER },
        createElement(
          AppFrameContext,
          { value: FRAME },
          createElement(ActiveOrganizationProvider, {
            children: [
              createElement(page, { key: "page" }),
              createElement(Toaster, { key: "toasts" }),
            ],
            organization,
          }),
        ),
      ),
    ),
  );

  return api;
}

export function openDialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>(':not([data-overlay-exiting]) > [role="dialog"]');
}

export function shownToasts(): (string | null)[] {
  return [...document.querySelectorAll("[data-sonner-toast] [data-title]")].map(
    ({ textContent }) => textContent,
  );
}

export async function openContentPage(
  page: ComponentType,
  content: FakeContent,
  address: string,
): Promise<Api> {
  window.history.replaceState(null, "", address);
  const api = mountContentPage(page, content.answers);
  await wait(time.ONE_SECOND);

  return api;
}

export async function openNews(content: FakeContent, query = ""): Promise<Api> {
  return openContentPage(NewsPage, content, `/acme/news${query}`);
}

export async function openContent(content: FakeContent, query = ""): Promise<Api> {
  return openContentPage(FreeContentPage, content, `/acme/free-content${query}`);
}

export function changes({ calls }: Api): { body: unknown; name: string }[] {
  return calls.filter(({ name }) => !name.startsWith("GET"));
}

export function dialogText(): string {
  return openDialog()?.textContent ?? "";
}

export function postBox(): HTMLTextAreaElement | null {
  return openDialog()?.querySelector("textarea") ?? null;
}

export function postText(): string | undefined {
  return postBox()?.value;
}

export function edit(text: string): void {
  const box = postBox();

  if (box === null) {
    throw new Error("No post is open");
  }

  typeInto(box, text);
}

export function pickNetwork(name: string): void {
  const network = openDialog()?.querySelector(`[role="group"] [aria-label^="${name}"]`);

  if (!(network instanceof HTMLButtonElement)) {
    throw new Error(`No version for ${name}`);
  }

  click(network);
}

export async function closePost(): Promise<void> {
  click(buttonNamed("Close", openDialog() ?? document));
  await wait(time.ONE_SECOND);
}

export async function pickOption(name: string): Promise<void> {
  click(buttonNamed("More options"));
  await wait(time.ONE_SECOND);
  const options = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const option = options.find(({ textContent }) => textContent === name);

  if (option === undefined) {
    throw new Error(`No option "${name}"`);
  }

  act(() => option.click());
  await wait(time.ONE_SECOND);
}

export async function discardPost(): Promise<void> {
  await pickOption("Discard");
}

export async function pressPost(): Promise<void> {
  await pickOption("Post now");
  click(buttonNamed("Post"));
  await wait(0);
}

export function tiles(): HTMLAnchorElement[] {
  return [...document.querySelectorAll<HTMLAnchorElement>('a[href*="?post="][aria-label]')];
}

export function tileLabels(): (string | null)[] {
  return tiles().map((tile) => tile.getAttribute("aria-label"));
}

export function drafts(): (string | null)[] {
  return [...document.querySelectorAll("section > ul > li")].map(({ textContent }) => textContent);
}
