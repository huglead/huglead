import type { LeadDetailsDto, PreviewLeadDto } from "@huglead/shared/dtos";
import { LANDING_EXAMPLE } from "@web/content/marketing-copy";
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

const { person, post, source } = LANDING_EXAMPLE;
const portrait = leads.rachel.post?.portrait;

if (portrait === undefined) {
  throw new Error("Her post needs her portrait.");
}

const question = post.lastIndexOf(". ") + 2;

export const publicPost = {
  ask: post.slice(question),
  person,
  portrait,
  source,
  story: post.slice(0, question).trim(),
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
