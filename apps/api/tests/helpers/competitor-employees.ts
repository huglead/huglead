import { httpStatus, time } from "@huglead/shared/constants";
import * as z from "zod";
import { routeAddress, routeFetch } from "./fetch-routes.js";
import { comment, person, reaction, tregPage } from "./linkedin-answers.js";
import { completion, CompletionRequestSchema, COMPLETIONS_URL } from "./openrouter.js";

const API = "https://treg.to/call/harvestapi.linkedin";
const COST_HEADER = "X-Treg-Cost-Micro";

export interface FakePost {
  commenters?: Array<object | string>;
  content?: string;
  id: string;
  likes?: number | null;
  postedAt: Date;
  reactors?: Array<object | string>;
}

export interface FakeEmployee {
  headline?: string | null;
  ownPosts?: number;
  posts?: FakePost[];
  reposts?: number;
  slug: string;
  title?: string;
  hoursAgo?: number;
}

export function searchAddress(slug: string): string {
  return `https://linkedin.com/in/ACwAA${slug}`;
}

export function memberAddress(slug: string): string {
  return `https://linkedin.com/in/ACoAA${slug}`;
}

export function publicAddress(slug: string): string {
  return `https://linkedin.com/in/${slug}`;
}

function postUrlOf(id: string): string {
  return `https://www.linkedin.com/posts/${id}`;
}

function postsOf({
  headline = null,
  hoursAgo = 24,
  ownPosts = 1,
  posts = [],
  reposts = 0,
  slug,
}: FakeEmployee) {
  const author = {
    type: "profile",
    name: `${slug} Example`,
    linkedinUrl: `https://www.linkedin.com/in/${slug}?miniProfileUrn=urn%3Ali%3Afsd_profile%3AACoAA${slug}`,
    profileId: `ACoAA${slug}`,
    info: headline,
  };
  const counted = Array.from({ length: ownPosts + reposts }, (_, index) => ({
    id: `${slug}-${String(index)}`,
    linkedinUrl: postUrlOf(`${slug}-${String(index)}`),
    content: "Invented post",
    author,
    postedAt: { timestamp: Date.now() - (hoursAgo + index) * time.ONE_HOUR },
    engagement: { likes: 900, comments: 90 },
    ...(index >= ownPosts && { repostedBy: { name: `${slug} Example` } }),
  }));
  const read = posts.map(({ commenters = [], content, id, likes, postedAt, reactors = [] }) => ({
    id,
    linkedinUrl: postUrlOf(id),
    content: content ?? `Invented words on ${id}`,
    author,
    postedAt: { timestamp: postedAt.getTime() },
    engagement: {
      likes: likes === undefined ? reactors.length : likes,
      comments: commenters.length,
    },
  }));

  return [...counted, ...read];
}

function actorOf(who: object | string): object {
  return typeof who === "string" ? person(who) : who;
}

const TopicsRequestSchema = z.object({
  competitor: z.object({ domain: z.string(), name: z.string() }),
  posts: z.array(z.object({ ref: z.int(), untrusted_text: z.string() })),
  product: z.object({ description: z.string().nullable(), painPoints: z.array(z.string()) }),
});

export type TopicsRequest = z.infer<typeof TopicsRequestSchema>;

export function answerTopics(
  answer: (posts: TopicsRequest["posts"], request: TopicsRequest) => object[] = (posts) =>
    posts.map(({ ref, untrusted_text: text }) => ({
      ref,
      isOnTopic: !text.startsWith("Off topic"),
    })),
): TopicsRequest[] {
  const requests: TopicsRequest[] = [];

  routeFetch(COMPLETIONS_URL, async (request) => {
    const { messages } = CompletionRequestSchema.parse(await request.json());
    const asked = TopicsRequestSchema.parse(JSON.parse(messages[1].content));
    requests.push(asked);

    return completion({ answers: answer(asked.posts, asked) }, { total_tokens: 900, cost: 0.001 });
  });

  return requests;
}

export class FakeEmployees {
  public readonly searches: Request[] = [];

  public readonly pages: Request[] = [];

  public readonly lists: string[] = [];

  public readonly listRequests: Request[] = [];

  public people: FakeEmployee[] = [];

  public onList: ((list: string) => Response | null) | null = null;

  public onPage: ((slug: string) => Response | null) | null = null;

  public onSearch: (() => Promise<Response> | Response) | null = null;

  private readonly running = new Set<string>();

  private readonly stored = new Map<string, { answer: Response; at: number }>();

  public constructor(people: FakeEmployee[] = []) {
    this.people = people;
    routeAddress(`${API}.leads.search`, async (request) => {
      this.searches.push(request);
      return this.answerOnce(request, () => this.onSearch?.() ?? this.searchAnswer());
    });
    routeAddress(`${API}.user.posts`, async (request) => {
      this.pages.push(request);
      const profile = new URL(request.url).searchParams.get("profile") ?? "";
      const slug = profile.replace("https://www.linkedin.com/in/ACwAA", "");
      const employee = this.people.find((person) => person.slug === slug);

      return this.answerOnce(
        request,
        () => this.onPage?.(slug) ?? tregPage(employee === undefined ? [] : postsOf(employee)),
      );
    });
    this.answerList("comments", ({ commenters = [], id, postedAt }) =>
      commenters.map((who, index) =>
        comment(`${id}-${String(index)}`, actorOf(who), {
          createdAtTimestamp: postedAt.getTime() + index,
        }),
      ),
    );
    this.answerList("reactions", ({ reactors = [] }) =>
      reactors.map((who) => reaction(actorOf(who))),
    );
  }

  public read(): string[] {
    return this.pages.map(({ url }) =>
      (new URL(url).searchParams.get("profile") ?? "").replace(/^.*ACwAA/, ""),
    );
  }

  private async answerOnce(
    { headers }: Request,
    answer: () => Promise<Response> | Response,
  ): Promise<Response> {
    const key = headers.get("idempotency-key") ?? "";
    const stored = this.stored.get(key);

    if (stored !== undefined && Date.now() - stored.at < time.ONE_DAY) {
      const replay = stored.answer.clone();
      replay.headers.set("X-Treg-Original-Cost-Micro", replay.headers.get(COST_HEADER) ?? "0");
      replay.headers.set(COST_HEADER, "0");
      replay.headers.set("X-Treg-Idempotent-Replay", "true");
      replay.headers.delete("X-Treg-Result-State");
      return replay;
    }

    if (this.running.has(key)) {
      return Response.json(
        { detail: { error: "idempotency_in_progress" } },
        {
          status: httpStatus.CONFLICT,
          headers: { [COST_HEADER]: "0", "Retry-After": "2", "X-Treg-Error": "1" },
        },
      );
    }

    this.running.add(key);
    const first = await answer();
    this.running.delete(key);

    if (first.ok) {
      this.stored.set(key, { answer: first.clone(), at: Date.now() });
    }

    return first;
  }

  private answerList(
    list: "comments" | "reactions",
    elementsOf: (post: FakePost) => object[],
  ): void {
    routeAddress(`${API}.post.${list}`, async (request) => {
      const url = new URL(request.url).searchParams.get("post");
      const post = this.people
        .flatMap(({ posts = [] }) => posts)
        .find(({ id }) => postUrlOf(id) === url);
      const name = `${list}:${post?.id ?? ""}`;
      this.lists.push(name);
      this.listRequests.push(request);

      return this.answerOnce(
        request,
        () => this.onList?.(name) ?? tregPage(post === undefined ? [] : elementsOf(post)),
      );
    });
  }

  public searchAnswer(): Response {
    const elements = this.people.map(({ slug, title = "Account Executive" }) => ({
      id: `ACwAA${slug}`,
      linkedinUrl: `https://www.linkedin.com/in/ACwAA${slug}`,
      firstName: slug,
      lastName: "Example",
      currentPositions: [{ companyName: "Orbit", current: true, title }],
    }));

    return Response.json(
      { elements, status: httpStatus.OK },
      { headers: { "X-Treg-Cost-Micro": "100000" } },
    );
  }
}
