import type { LeadStatus, LeadWithContext } from "@huglead/db";
import type { RequestLeadConnectionBody, SendLeadMessageBody } from "@huglead/shared/validators";
import { randomUUID } from "node:crypto";
import { written } from "./engine-leads.js";
import type { FakePerson } from "./fake-linkedin.js";
import type { FakeUnipile } from "./fake-unipile.js";
import { seedReadyLead } from "./lead-email.js";
import type { OrganizationRoster } from "./organization-roster.js";

export const DIRECT_TEXT = "Hi Odalys,\n\nsaw that you compare invoicing tools. Want to see ours?";

export interface LinkedinLead {
  address: string;
  lead: LeadWithContext;
  person: FakePerson;
}

interface LinkedinLeadSeed extends Partial<FakePerson> {
  /** The post of their own that made them a lead. */
  postUrl?: string;
  status?: LeadStatus;
}

export async function seedLinkedinLead(
  unipile: FakeUnipile,
  organization: Pick<OrganizationRoster, "organizationId">,
  { postUrl, status, ...change }: LinkedinLeadSeed = {},
): Promise<LinkedinLead> {
  const person = unipile.linkedin.join(change.slug ?? `odalys-${randomUUID()}`, change);
  const address = `https://linkedin.com/in/${encodeURIComponent(person.slug)}`;
  const lead = await seedReadyLead(organization, {
    lead: {
      editedName: "Odalys Renner",
      messages: { direct: written(DIRECT_TEXT) },
      personKey: address,
      ...(status !== undefined && { status }),
    },
    signal: postUrl === undefined ? null : { source: "linkedin", url: postUrl },
  });

  return { address, lead, person };
}

export function seenProfile(
  { address }: Pick<LinkedinLead, "address">,
  after: string | null = null,
): RequestLeadConnectionBody {
  return { address, after };
}

export function seenMessage(
  { address }: Pick<LinkedinLead, "address">,
  after: string | null = null,
  change: Partial<SendLeadMessageBody> = {},
): SendLeadMessageBody {
  return { address, after, text: DIRECT_TEXT, ...change };
}

export function profileReads(unipile: FakeUnipile): Request[] {
  return unipile.requests.filter(
    ({ method, url }) => method === "GET" && /\/users\/(?!me\/)[^/]+$/u.test(new URL(url).pathname),
  );
}

export function callsTo(unipile: FakeUnipile, path: RegExp): Request[] {
  return unipile.requests.filter(
    ({ method, url }) => method === "POST" && path.test(new URL(url).pathname),
  );
}
