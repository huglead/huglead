import { httpStatus, time } from "@huglead/shared/constants";
import * as z from "zod";
import { routeAddress, routeFetch } from "./fetch-routes.js";
import { comment, person, reaction, tregPage } from "./linkedin-answers.js";
import { completion, CompletionRequestSchema, COMPLETIONS_URL } from "./openrouter.js";

const API = "https://treg.to/call/harvestapi.linkedin";

export interface FakePost {
  /** Names of people, or their data. */
  commenters?: Array<object | string>;
  content?: string;
  id: string;
  /** How many LinkedIn counts, when that differs from how many it lists. */
  likes?: number | null;
  postedAt: Date;
  reactors?: Array<object | string>;
}

export interface FakeEmployee {
  headline?: string | null;
  ownPosts?: number;
  /** Posts whose readers are listed too, beside the others. */
  posts?: FakePost[];
  reposts?: number;
  slug: string;
  title?: string;
  /** Hours since the newest post; each older one is an hour further back. */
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
  product: z.object({ description: z.string(), painPoints: z.array(z.string()) }),
});

export type TopicsRequest = z.infer<typeof TopicsRequestSchema>;

/** Answers which posts are on topic: all but those that begin with "Off topic". */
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

/** Answers LinkedIn's people search and each person's posts, and keeps every request. */
export class FakeEmployees {
  public readonly searches: Request[] = [];

  public readonly pages: Request[] = [];

  /** The lists of who engaged with a post, such as "comments:71". */
  public readonly lists: string[] = [];

  public readonly listRequests: Request[] = [];

  public people: FakeEmployee[] = [];

  public onList: ((list: string) => Response | null) | null = null;

  public onPage: ((slug: string) => Response | null) | null = null;

  public onSearch: (() => Response) | null = null;

  private readonly paidKeys = new Set<string>();

  public constructor(people: FakeEmployee[] = []) {
    this.people = people;
    routeAddress(`${API}.leads.search`, async (request) => {
      this.searches.push(request);
      return this.paidOnce(request, this.onSearch?.() ?? this.searchAnswer());
    });
    routeAddress(`${API}.user.posts`, async (request) => {
      this.pages.push(request);
      const profile = new URL(request.url).searchParams.get("profile") ?? "";
      const slug = profile.replace("https://www.linkedin.com/in/ACwAA", "");
      const employee = this.people.find((person) => person.slug === slug);
      const page = this.onPage?.(slug) ?? tregPage(employee === undefined ? [] : postsOf(employee));
      return this.paidOnce(request, page);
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

  /** Like treg, charges nothing for a call it answered before under the same key. */
  private paidOnce({ headers }: Request, answer: Response): Response {
    const key = headers.get("idempotency-key") ?? "";

    if (this.paidKeys.has(key)) {
      answer.headers.set("X-Treg-Cost-Micro", "0");
      answer.headers.set("X-Treg-Idempotent-Replay", "true");
    } else if (answer.ok) {
      this.paidKeys.add(key);
    }

    return answer;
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

      const page = this.onList?.(name) ?? tregPage(post === undefined ? [] : elementsOf(post));
      return this.paidOnce(request, page);
    });
  }

  private searchAnswer(): Response {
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
