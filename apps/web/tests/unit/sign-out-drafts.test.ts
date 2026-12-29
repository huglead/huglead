// @vitest-environment happy-dom
import { httpStatus, time } from "@huglead/shared/constants";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionViewer } from "../../src/hooks/useSessionUser";
import { useSwitchAccount } from "../../src/hooks/useSwitchAccount";
import { readAnswerDraft, saveAnswerDraft } from "../../src/lib/answer-draft";
import { answerDraftKey } from "../../src/lib/storage-keys";
import { ClientSessionGuard } from "../../src/providers/ClientSessionGuard";
import { mount, unmountAll, wait } from "../support/dom";

const { authFetch } = vi.hoisted(() => {
  const answerAuth = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", answerAuth);
  return { authFetch: answerAuth };
});

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  RedirectType: { push: "push" },
  usePathname: () => "/acme/leads",
  useRouter: () => ({ refresh: vi.fn() }),
}));

const USER = {
  createdAt: "2026-01-01T00:00:00.000Z",
  email: "ada@acme.example",
  emailVerified: true,
  id: "user-ada",
  image: null,
  name: "Ada Lovelace",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const DRAFT = { sentBefore: 0, text: "Sure, Thursday at 10?" };
const DRAFT_KEYS = [
  { channel: "email", leadId: "lead-1", organizationId: "org-1" },
  { channel: "direct", leadId: "lead-2", organizationId: "org-2" },
].map((place) => answerDraftKey({ ...place, userId: USER.id }));
const OTHER_KEY = "huglead_test_other";

let isSignedIn: boolean;
let signOutStatus: number;
let signOut: () => Promise<void>;
let switchAccount: () => void;

function keptDrafts(): number {
  return DRAFT_KEYS.filter((key) => readAnswerDraft(key) !== null).length;
}

function Member(): ReactNode {
  signOut = useSessionViewer().signOut;
  return null;
}

function Visitor(): ReactNode {
  switchAccount = useSwitchAccount("#login").switchAccount;
  return null;
}

async function open(page: ReactNode): Promise<void> {
  mount(createElement(QueryClientProvider, { client: new QueryClient() }, page));
  await wait(time.ONE_SECOND);
}

async function openApp(): Promise<void> {
  await open(createElement(ClientSessionGuard, { children: createElement(Member) }));
}

beforeEach(() => {
  vi.useFakeTimers();
  isSignedIn = true;
  signOutStatus = httpStatus.OK;
  authFetch.mockImplementation(async (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);

    if (pathname.endsWith("/sign-out")) {
      isSignedIn = signOutStatus !== httpStatus.OK;
      return Response.json({ success: !isSignedIn }, { status: signOutStatus });
    }

    return Response.json(
      isSignedIn ? { session: { id: "session-1", userId: USER.id }, user: USER } : null,
    );
  });
  sessionStorage.setItem(OTHER_KEY, "1");
  DRAFT_KEYS.forEach((key) => saveAnswerDraft(key, DRAFT));
});

afterEach(() => {
  unmountAll();
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
});

describe("the answers a member was still writing", () => {
  it("are all gone the moment they log out, and nothing else is", async () => {
    await openApp();
    expect(keptDrafts()).toBe(DRAFT_KEYS.length);

    await act(async () => signOut());
    expect(keptDrafts()).toBe(0);
    expect(sessionStorage.getItem(OTHER_KEY)).toBe("1");
  });

  it("stay when logging out failed", async () => {
    await openApp();
    signOutStatus = httpStatus.INTERNAL_SERVER_ERROR;

    await act(async () => expect(signOut()).rejects.toThrow("Couldn't log out"));
    await wait(time.ONE_SECOND);
    expect(keptDrafts()).toBe(DRAFT_KEYS.length);
  });

  it("stay when the page is left to reconnect an account and opened again", async () => {
    await openApp();
    unmountAll();
    await openApp();

    expect(keptDrafts()).toBe(DRAFT_KEYS.length);
  });

  it("are gone here too when they log out in another tab", async () => {
    await openApp();
    isSignedIn = false;
    const newValue = JSON.stringify({ data: { trigger: "signout" }, event: "session" });
    window.dispatchEvent(new StorageEvent("storage", { key: "better-auth.message", newValue }));
    await wait(time.ONE_SECOND);

    expect(keptDrafts()).toBe(0);
  });

  it("are gone when they switch to another account", async () => {
    await open(createElement(Visitor));
    act(() => switchAccount());
    await wait(time.ONE_SECOND);

    expect(keptDrafts()).toBe(0);
  });
});
