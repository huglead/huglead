import {
  LeadResponseSchema,
  type SendingAccountKind,
  SendingLinkResponseSchema,
} from "@huglead/shared/dtos";
import type {
  ConfirmSendingConnectionBody,
  StartSendingConnectionBody,
} from "@huglead/shared/validators";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import * as z from "zod";
import { expect } from "../fixtures";
import { fakeUnipileOrigin } from "../ports";

const LinkedinPersonSchema = z.object({ requests: z.number(), texts: z.array(z.string()) });

type LinkedinPerson = z.infer<typeof LinkedinPersonSchema>;

/** The button of the dialog that warns before a login. */
export function goToUnipile(page: Page): Locator {
  return page.getByRole("dialog").getByRole("button", { exact: true, name: "Go to Unipile" });
}

export function logInButton(page: Page): Locator {
  return page.getByRole("button", { exact: true, name: "Log in" });
}

/** Logs in at the fake without a browser. */
export async function connectViaApi(
  apiRequest: APIRequestContext,
  organizationId: string,
  kind: SendingAccountKind,
): Promise<void> {
  const connections = `/api/organizations/${organizationId}/sending/connections`;
  const body: StartSendingConnectionBody = { kind };
  const started = await apiRequest.post(connections, { data: body });
  const { link } = SendingLinkResponseSchema.parse(await started.json()).data;
  const loggedIn = await apiRequest.post(link, { maxRedirects: 0 });
  const { searchParams } = new URL(loggedIn.headers()["location"] ?? "");
  const login: ConfirmSendingConnectionBody = {
    accountId: searchParams.get("account_id") ?? "",
    state: searchParams.get("state") ?? "",
  };
  const confirmed = await apiRequest.post(`${connections}/confirm`, { data: login });
  expect(confirmed.ok(), `connecting ${kind} failed: ${await confirmed.text()}`).toBe(true);
}

/** Lets the fake know who is behind a lead. Returns the address of that person at the fake. */
export async function joinLinkedinViaApi(
  apiRequest: APIRequestContext,
  organizationId: string,
  lead: { id: string; name: string },
): Promise<string> {
  const opened = await apiRequest.get(`/api/organizations/${organizationId}/leads/${lead.id}`);
  const { messages } = LeadResponseSchema.parse(await opened.json()).data;
  const address = messages.find(({ channel }) => channel === "direct")?.sendTo ?? "";
  const slug = new URL(address).pathname.split("/").at(-1) ?? "";
  const person = `${fakeUnipileOrigin}/linkedin/people/${slug}`;
  const joined = await apiRequest.put(person, { data: { name: lead.name } });
  expect(joined.ok(), `the fake should know ${lead.name}`).toBe(true);

  return person;
}

export async function reachedOnLinkedin(
  apiRequest: APIRequestContext,
  person: string,
): Promise<LinkedinPerson> {
  return LinkedinPersonSchema.parse(await (await apiRequest.get(person)).json());
}

export async function acceptInvitation(
  apiRequest: APIRequestContext,
  person: string,
): Promise<void> {
  const accepted = await apiRequest.post(`${person}/accept`);
  expect(accepted.ok(), "the fake should report the new connection").toBe(true);
}

export async function writeOnLinkedin(
  apiRequest: APIRequestContext,
  person: string,
  text: string,
): Promise<void> {
  const written = await apiRequest.post(`${person}/write`, {
    data: text,
    headers: { "Content-Type": "text/plain" },
  });
  expect(written.ok(), "the fake should deliver the message").toBe(true);
}
