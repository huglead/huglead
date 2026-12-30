import type { Campaign } from "@huglead/db";
import { describe, expect, it } from "vitest";
import { newsQuestionsOf } from "../../../../src/engine/news/questions.js";

type AskedCampaign = Pick<Campaign, "icp" | "keywords" | "status" | "targetIndustries">;

function campaign(changes: Partial<AskedCampaign> = {}): AskedCampaign {
  return { icp: "", keywords: [], status: "active", targetIndustries: [], ...changes };
}

describe("newsQuestionsOf", () => {
  it("asks about the market, the customers and the topics of the active campaigns", () => {
    const questions = newsQuestionsOf(
      { description: "Invoices for studios", industry: "Fintech" },
      [
        campaign({
          icp: "Owners of small design studios.",
          keywords: ["late payments", "invoicing"],
          targetIndustries: ["Design", "Architecture"],
        }),
        campaign({ icp: "Bookkeepers.", keywords: ["invoicing"], targetIndustries: ["Design"] }),
        campaign({ icp: "Dentists", keywords: ["teeth"], status: "paused" }),
      ],
    );

    expect(questions).toEqual([
      "Fintech",
      "Owners of small design studios. Bookkeepers. Design, Architecture",
      "late payments, invoicing",
    ]);
  });

  it("describes the market when there is no industry, and skips what is empty", () => {
    const description = "Invoices for studios";

    expect(newsQuestionsOf({ description, industry: null }, [campaign()])).toEqual([description]);
    expect(newsQuestionsOf({ description, industry: " " }, [])).toEqual([description]);
    expect(newsQuestionsOf({ description: null, industry: null }, [campaign()])).toEqual([]);
  });

  it("asks about ten topics at most, and cuts long questions at 500 characters", () => {
    const keywords = Array.from({ length: 11 }, (_, index) => `topic${String(index + 1)}`);
    const [market = "", topics = ""] = newsQuestionsOf(
      { description: "word ".repeat(200), industry: null },
      [campaign({ keywords })],
    );

    expect(market.length).toBeLessThanOrEqual(500);
    expect(market).toMatch(/word$/);
    expect(topics.split(", ")).toEqual(keywords.slice(0, 10));
  });
});
