import type { LeadDetailsDto, LeadSummaryDto } from "@huglead/shared/dtos";
import { hoursAgo, leads, summaryOf, type DemoLead } from "../../fixtures";

export const WEBSITE = "easyvanroutes.example";

const MESSAGE =
  "Hi Rachel, our route planner can replace that spreadsheet. Want to see how it works?";

/** The search has only just found them, and at first with one signal each. */
function justFound({ details, ...lead }: DemoLead, minutes: number, whyNow: string): DemoLead {
  return { ...lead, details: { ...details, foundAt: hoursAgo(minutes / 60), whyNow } };
}

function rowOf(lead: DemoLead): LeadSummaryDto {
  return { ...summaryOf(lead), photoUrl: lead.post?.portrait ?? null, signalCount: 1 };
}

const rachel = justFound(leads.rachel, 2, "Needs to replace a route spreadsheet.");

export const RACHEL = 1;

export const found: readonly LeadSummaryDto[] = [
  rowOf(justFound(leads.greg, 1, "Plans 12 deliveries a day by hand.")),
  rowOf(rachel),
  rowOf(justFound(leads.megan, 3, "Their courier app doubled its price.")),
  rowOf(justFound(leads.laura, 5, "Copies addresses into a map app.")),
];

const { ask, portrait, text } = leads.rachel.post ?? {};

if (ask === undefined || portrait === undefined || text === undefined) {
  throw new Error("Her post needs a question and her portrait.");
}

export const publicPost = {
  ask,
  person: leads.rachel.details.name,
  portrait,
  source: "Found in a public LinkedIn post",
  story: text.replace(ask, "").trim(),
} as const;

const ready: LeadDetailsDto = {
  ...rachel.details,
  messages: rachel.details.messages.map((message) => ({ ...message, text: MESSAGE })),
};

export const draft = {
  ready,
  sent: {
    ...ready,
    messages: ready.messages.map((message) => ({ ...message, sent: true })),
    status: "contacted",
  },
} satisfies Record<string, LeadDetailsDto>;
