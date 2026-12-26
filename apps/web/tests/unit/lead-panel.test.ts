// @vitest-environment happy-dom
import { httpStatus } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadPanel } from "../../src/components/leads/LeadPanel";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { buttonNamed, click, mount, unmountAll } from "../support/dom";
import { leadDetailsFixture } from "../support/lead-preview-fixture";
import { ORGANIZATION_ID } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const STAYED_MS = 600;
const DRAFTING_REFRESH_MS = 2000;
const LOOKUP_REFRESH_MS = 15_000;
const LEAD_IDS = ["lead-1", "lead-2", "lead-3", "lead-4", "lead-5"] as const;
const [LEAD_ID] = LEAD_IDS;

type Answer = () => LeadDetailsDto | null | Promise<LeadDetailsDto>;

let answers: Record<"GET" | "opened" | "rejection", Answer>;
let opened: { body: unknown; leadId: string | undefined }[];
let step: (leadId: string) => void;

function Panel() {
  const [leadId, setLeadId] = useState<string>(LEAD_ID);
  step = (next) => act(() => setLeadId(next));

  return createElement(LeadPanel, {
    key: leadId,
    leadId,
    onChanged: vi.fn(),
    onClose: vi.fn(),
    onPickStatus: vi.fn(),
    organizationId: ORGANIZATION_ID,
    summary: undefined,
  });
}

const answerCall: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  const [, leadId, action] =
    pathname
      .split("/leads/")
      .at(-1)
      ?.match(/^([^/]+)\/?(.*)$/u) ?? [];

  if (action === "opened") {
    opened.push({ body: JSON.parse(String(init?.body)), leadId });
  }

  const data = await answers[action === "opened" || action === "rejection" ? action : "GET"]();

  return data === null
    ? Response.json({ error: "Internal error", success: false }, { status: httpStatus.BAD_GATEWAY })
    : Response.json({ data, success: true });
};

function pass(milliseconds: number): Promise<unknown> {
  return act(() => vi.advanceTimersByTimeAsync(milliseconds));
}

function shownText(): string {
  return document.body.textContent;
}

async function openPanel(): Promise<void> {
  mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ApiClientProvider, { children: createElement(Panel), fetch: answerCall }),
    ),
  );
  await pass(1);
}

beforeEach(() => {
  vi.useFakeTimers();
  opened = [];
  const drafting = leadDetailsFixture({ draft: "drafting" });
  answers = {
    GET: () => leadDetailsFixture(),
    opened: () => drafting,
    rejection: () => leadDetailsFixture({ status: "rejected" }),
  };
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("opening a lead", () => {
  it("asks for its message once the reader stayed, and shows it without a reload", async () => {
    await openPanel();
    await pass(STAYED_MS - 2);
    expect(opened).toEqual([]);
    expect(shownText()).toContain("Drafting a reply…");

    await pass(2);
    expect(opened).toEqual([{ body: { retry: false }, leadId: LEAD_ID }]);

    const written = leadDetailsFixture({
      messages: [
        { channel: "direct", sendTo: null, sent: false, subject: null, text: "Hi Robin, a look?" },
      ],
    });
    answers.GET = () => written;
    await pass(DRAFTING_REFRESH_MS);

    expect(shownText()).toContain("Hi Robin, a look?");
    expect(shownText()).not.toContain("Drafting a reply…");
    expect(opened).toHaveLength(1);
  });

  it("asks only for the lead the reader stops on when stepping quickly", async () => {
    await openPanel();

    for (const leadId of LEAD_IDS.slice(1)) {
      await pass(STAYED_MS / 2);
      step(leadId);
    }

    await pass(STAYED_MS * 2);
    expect(opened).toEqual([{ body: { retry: false }, leadId: LEAD_IDS.at(-1) }]);
  });

  it("waits until the lead was looked up", async () => {
    answers.GET = () => leadDetailsFixture({ status: "new" });
    await openPanel();
    await pass(STAYED_MS * 2);
    expect(opened).toEqual([]);

    answers.GET = () => leadDetailsFixture();
    await pass(LOOKUP_REFRESH_MS + STAYED_MS);
    expect(opened).toHaveLength(1);
  });

  it("asks again only when the reader presses Try again", async () => {
    answers.GET = () => leadDetailsFixture({ draft: "failed" });
    answers.opened = answers.GET;
    await openPanel();
    await pass(STAYED_MS + LOOKUP_REFRESH_MS);
    expect(opened).toHaveLength(1);

    answers.opened = () => leadDetailsFixture({ draft: "drafting" });
    click(buttonNamed("Try again"));
    await pass(1);

    expect(opened.map(({ body }) => body)).toEqual([{ retry: false }, { retry: true }]);
    expect(shownText()).toContain("Drafting a reply…");
  });

  it("asks for the message again when a rejection is taken back before it was written", async () => {
    await openPanel();
    await pass(STAYED_MS);
    click(buttonNamed("Reject Robin Orbit"));
    await pass(1);

    answers.rejection = () => leadDetailsFixture();
    click(buttonNamed("Undo"));
    await pass(1 + STAYED_MS);

    expect(opened).toHaveLength(2);
    expect(shownText()).toContain("Drafting a reply…");
  });

  it("says that the message couldn't be written when the request fails", async () => {
    answers.opened = () => null;
    await openPanel();
    await pass(STAYED_MS);

    expect(shownText()).toContain("We couldn't write this reply.");
  });

  it.each([
    ["the opening", "opened", STAYED_MS],
    ["a refresh", "GET", STAYED_MS + DRAFTING_REFRESH_MS],
  ] as const)("keeps a rejection when %s answers after it", async (_, late, askedAfterMs) => {
    const { promise, resolve } = Promise.withResolvers<LeadDetailsDto>();
    await openPanel();
    answers[late] = () => promise;
    await pass(askedAfterMs);

    click(buttonNamed("Reject Robin Orbit"));
    await pass(1);
    resolve(leadDetailsFixture({ draft: "drafting" }));
    await pass(1);

    expect(shownText()).toContain("Rejected");
    expect(shownText()).not.toContain("Drafting a reply…");
  });
});
