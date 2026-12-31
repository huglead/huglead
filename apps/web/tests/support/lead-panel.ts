import { time } from "@huglead/shared/constants";
import type { SendingAccountKind, SendingAccountState, SendingDto } from "@huglead/shared/dtos";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { vi } from "vitest";
import { LeadPanel } from "../../src/components/leads/LeadPanel";
import { SessionViewerContext, type SessionViewer } from "../../src/hooks/useSessionUser";
import { NO_NEIGHBOURS } from "../../src/lib/lead-neighbours";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { mount, wait } from "./dom";
import { ORGANIZATION_ID } from "./product-api";
import { ORGANIZATION } from "./settings-page";

export const LEAD_ID = "5b0f2c1e-2f0f-4a7b-8f55-0c3f1f1a7d10";
export const ANSWERED_MS = 200;

export function answerWith(data: unknown): Response {
  return Response.json({ data, success: true });
}

export function refuse(status: number, message: string): Response {
  return Response.json({ message, success: false }, { status });
}

export function sendingFrom(kind: SendingAccountKind, state: SendingAccountState): SendingDto {
  return {
    accepted: [],
    accounts: [{ id: LEAD_ID, isSlow: false, kind, name: "Ada Lovelace", state }],
    status: "on",
  };
}

export function shownText(): string {
  return document.body.textContent;
}

export function buttonsAt(message: string, selector = "button, a"): string[] {
  const section = [...document.querySelectorAll("section")].find(({ textContent }) =>
    textContent.includes(message),
  );

  return [...(section?.querySelectorAll(selector) ?? [])].map(({ textContent }) => textContent);
}

export function connectPopup(account: "email" | "LinkedIn"): HTMLElement | null {
  return document.querySelector(`[role="dialog"][aria-label="Your ${account} isn't connected"]`);
}

export function emailRows(): string[] {
  const bar = [...document.querySelectorAll("p")].find(({ textContent }) =>
    ["New email", "Sent email"].includes(textContent),
  );
  const rows = bar?.parentElement?.querySelectorAll("dl > div") ?? [];

  return [
    ...(bar === undefined ? [] : [bar.textContent]),
    ...[...rows].map(({ children }) =>
      [...children].map(({ textContent }) => textContent).join(": "),
    ),
  ];
}

interface OpenPanelOptions {
  client?: QueryClient;
  leadId?: string;
  userId?: string;
}

function viewerWith(id: string): SessionViewer {
  return {
    signOut: vi.fn(),
    user: { createdAt: new Date(0), email: "ada@acme.example", id, image: null, name: "Ada" },
  };
}

export async function openLeadPanel(
  answerCall: typeof fetch,
  {
    client = new QueryClient({ defaultOptions: { mutations: { networkMode: "always" } } }),
    leadId = LEAD_ID,
    userId = "user-ada",
  }: OpenPanelOptions = {},
): Promise<void> {
  const panel = createElement(LeadPanel, {
    leadId,
    neighbours: NO_NEIGHBOURS,
    onChanged: vi.fn(),
    onClose: vi.fn(),
    onPickStatus: vi.fn(),
    onStep: vi.fn(),
    organizationId: ORGANIZATION_ID,
    summary: undefined,
  });
  mount(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ApiClientProvider, {
        children: createElement(ActiveOrganizationProvider, {
          children: createElement(SessionViewerContext, { value: viewerWith(userId) }, panel),
          organization: ORGANIZATION,
        }),
        fetch: answerCall,
      }),
    ),
  );
  await wait(3 * time.ONE_SECOND);
}
