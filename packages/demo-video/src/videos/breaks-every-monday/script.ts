import { leads, type DemoLead } from "../../fixtures";

export interface Line {
  ask: string;
  askWidth: number;
  intro: string;
  lead: DemoLead;
  reply: string;
}

// The posts and messages of the fixtures, cut to what a muted loop has time for.
// `askWidth` is the width of `ask` in the post's type, in card pixels.
export const script = {
  greg: {
    ask: "plan twelve drops?",
    askWidth: 940,
    intro: "Simpler way to",
    lead: leads.greg,
    reply: "Hi Greg,\ntwelve drops, one route.",
  },
  megan: {
    ask: "doubled its price.",
    askWidth: 850,
    intro: "Our courier app",
    lead: leads.megan,
    reply: "Hi Megan,\nour price stays flat.",
  },
  rachel: {
    ask: "breaks every Monday.",
    askWidth: 1016,
    intro: "Our route spreadsheet",
    lead: leads.rachel,
    reply: "Hi Rachel,\nwe can replace that spreadsheet.",
  },
} satisfies Record<string, Line>;
