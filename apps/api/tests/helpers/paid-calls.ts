import { httpStatus } from "@huglead/shared/constants";
import * as z from "zod";
import type { ProposedCompetitor } from "../../src/engine/profile/competitors.js";
import { acmePlan, acmeProfile, SCRAPE_URL } from "./engine-profile.js";
import { installFetchRoutes, routeAddress } from "./fetch-routes.js";
import { gradeFor } from "./grader.js";
import { completion, COMPLETIONS_URL } from "./openrouter.js";
import { SEARCH_URL } from "./web-answers.js";

export type PaidCallKind =
  | "competitor:linkedin"
  | "competitor:x"
  | "employees:posts"
  | "employees:search"
  | "jobs"
  | "model:event_plan"
  | "model:product_profile"
  | "model:search_plan"
  | "model:signal_grades"
  | "people"
  | "search:linkedin"
  | "search:reddit"
  | "search:web"
  | "search:x";

type ModelAnswerName = z.infer<typeof ModelAnswerNameSchema>;

interface PaidCall {
  input: unknown;
  kind: PaidCallKind;
}

const ModelAnswerNameSchema = z.enum([
  "event_plan",
  "product_profile",
  "search_plan",
  "signal_grades",
]);
const ModelRequestSchema = z.object({
  messages: z.tuple([z.unknown(), z.object({ content: z.string() })]),
  response_format: z.object({ json_schema: z.object({ name: ModelAnswerNameSchema }) }),
});
const GradeQuestionSchema = z.object({ signals: z.array(z.object({ ref: z.int() })) });
const RedditRequestSchema = z.object({ url: z.url() });
const WebRequestSchema = z.object({ query: z.string() });

const EVENT_PLAN = {
  titles: ["Buyer"],
  industries: ["Retail"],
  company_sizes: ["1_10"],
  locations: ["Portugal"],
  opening: "Sales Manager",
};

const TREG = "https://treg.to/call";

export class PaidCalls {
  public readonly calls: PaidCall[] = [];

  public readonly foundCompetitors: ProposedCompetitor[] = [];

  public readonly foundNews: string[] = ["retail startup raises funding"];

  public onModelCall: (() => Promise<void>) | null = null;

  public onSearchPlan: ((input: unknown) => typeof acmePlan) | null = null;

  private readonly modelAnswers = {
    event_plan: { ...EVENT_PLAN, funding_news: this.foundNews },
    product_profile: { ...acmeProfile, competitors: this.foundCompetitors },
    search_plan: acmePlan,
  };

  public constructor() {
    installFetchRoutes();
    routeAddress(COMPLETIONS_URL, async (request) => this.answerModel(request));
    routeAddress(SCRAPE_URL, async (request) => {
      const { url } = RedditRequestSchema.parse(await request.json());
      this.add("search:reddit", new URL(url).searchParams.get("q"));
      return Response.json({ parsed: { success: true, data: { posts: [] } } });
    });
    routeAddress(SEARCH_URL, async (request) => {
      this.add("search:web", WebRequestSchema.parse(await request.json()).query);
      return Response.json({ results: [] });
    });
    routeAddress("https://api.socialdata.tools/twitter/search", async ({ url }) => {
      this.add("search:x", new URL(url).searchParams.get("query"));
      return Response.json({ next_cursor: null, tweets: [] });
    });
    routeAddress(`${TREG}/contactout.people.search`, async (request) => {
      this.add("people", await request.json());
      const metadata = { page: 1, page_size: 15, total_results: 0 };
      return Response.json({ metadata, profiles: [], status_code: httpStatus.OK });
    });
    this.answerList("jobs", "harvestapi.linkedin.search.jobs", "elements", "search");
    this.answerList("search:linkedin", "harvestapi.linkedin.post.search", "elements", "search");
    this.answerList(
      "competitor:linkedin",
      "harvestapi.linkedin.company.posts",
      "elements",
      "company",
    );
    this.answerList("competitor:x", "getxapi.x.user.followers", "followers", "userName");
    this.answerList(
      "employees:search",
      "harvestapi.linkedin.leads.search",
      "elements",
      "currentCompanies",
    );
    this.answerList("employees:posts", "harvestapi.linkedin.user.posts", "elements", "profile");
  }

  public count(kind: PaidCallKind): number {
    return this.inputs(kind).length;
  }

  public inputs(kind: PaidCallKind): unknown[] {
    return this.calls.flatMap((call) => (call.kind === kind ? [call.input] : []));
  }

  public kinds(): PaidCallKind[] {
    return [...new Set(this.calls.map(({ kind }) => kind))].toSorted();
  }

  private add(kind: PaidCallKind, input: unknown): void {
    this.calls.push({ input, kind });
  }

  private answerList(kind: PaidCallKind, endpoint: string, list: string, asked: string): void {
    routeAddress(`${TREG}/${endpoint}`, async ({ url }) => {
      this.add(kind, new URL(url).searchParams.get(asked));
      return Response.json({ [list]: [] });
    });
  }

  private async answerModel(request: Request): Promise<Response> {
    const { messages, response_format: format } = ModelRequestSchema.parse(await request.json());
    const { name } = format.json_schema;
    const input: unknown = JSON.parse(messages[1].content);
    this.add(`model:${name}`, input);

    const { onModelCall } = this;
    this.onModelCall = null;
    await onModelCall?.();

    return completion(this.answerOf(name, input), { cost: 0.01, total_tokens: 900 });
  }

  private answerOf(name: ModelAnswerName, input: unknown): object {
    if (name === "signal_grades") {
      return this.weakGrades(input);
    }

    return (name === "search_plan" && this.onSearchPlan?.(input)) || this.modelAnswers[name];
  }

  private weakGrades(input: unknown) {
    const { signals } = GradeQuestionSchema.parse(input);
    return { grades: signals.map((signal) => gradeFor(signal, { intent: 10 })) };
  }
}
