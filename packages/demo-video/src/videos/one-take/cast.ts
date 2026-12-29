import type { LeadDetailsDto, PreviewLeadDto } from "@huglead/shared/dtos";
import { leads, summaryOf, type DemoLead } from "../../fixtures";

export const WEBSITE = "easyvanroutes.example";

const WHY = "Needs to replace a route spreadsheet.";

function previewOf(lead: DemoLead, whyNow: string): PreviewLeadDto {
  return {
    ...summaryOf(lead),
    industry: null,
    location: null,
    photoUrl: lead.post?.portrait ?? null,
    whyNow,
  };
}

export const RACHEL = 1;

export const found: readonly PreviewLeadDto[] = [
  previewOf(leads.greg, "Plans 12 deliveries a day by hand."),
  previewOf(leads.rachel, WHY),
  previewOf(leads.megan, "Their courier app doubled its price."),
  previewOf(leads.laura, "Copies addresses into a map app."),
];

const portrait = leads.rachel.post?.portrait;

if (portrait === undefined) {
  throw new Error("Her post needs her portrait.");
}

export const publicPost = {
  ask: "What can replace it?",
  person: leads.rachel.details.name,
  portrait,
  source: "Found in a public LinkedIn post",
  story: "Our delivery routes live in a spreadsheet and it breaks every Monday.",
} as const;

const MESSAGE = "Hi Rachel, our route planner can replace that spreadsheet. Want to see it?";

const ready: LeadDetailsDto = {
  ...leads.rachel.details,
  messages: leads.rachel.details.messages.map((message) => ({ ...message, text: MESSAGE })),
  whyNow: WHY,
};

export const draft = {
  ready,
  sent: {
    ...ready,
    messages: ready.messages.map((message) => ({ ...message, sent: true })),
    status: "contacted",
  },
} satisfies Record<string, LeadDetailsDto>;
