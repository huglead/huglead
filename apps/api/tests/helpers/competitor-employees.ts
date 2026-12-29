import { httpStatus, time } from "@huglead/shared/constants";
import { routeAddress } from "./fetch-routes.js";
import { tregPage } from "./linkedin-answers.js";

const API = "https://treg.to/call/harvestapi.linkedin";

export interface FakeEmployee {
  headline?: string | null;
  ownPosts?: number;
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

function postsOf({
  headline = null,
  hoursAgo = 24,
  ownPosts = 1,
  reposts = 0,
  slug,
}: FakeEmployee) {
  return Array.from({ length: ownPosts + reposts }, (_, index) => ({
    id: `${slug}-${String(index)}`,
    linkedinUrl: `https://www.linkedin.com/posts/${slug}-${String(index)}`,
    content: "Invented post",
    author: {
      type: "profile",
      name: `${slug} Example`,
      linkedinUrl: `https://www.linkedin.com/in/${slug}?miniProfileUrn=urn%3Ali%3Afsd_profile%3AACoAA${slug}`,
      profileId: `ACoAA${slug}`,
      info: headline,
    },
    postedAt: { timestamp: Date.now() - (hoursAgo + index) * time.ONE_HOUR },
    engagement: { likes: 900, comments: 90 },
    ...(index >= ownPosts && { repostedBy: { name: `${slug} Example` } }),
  }));
}

/** Answers LinkedIn's people search and each person's posts, and keeps every request. */
export class FakeEmployees {
  public readonly searches: Request[] = [];

  public readonly pages: Request[] = [];

  public people: FakeEmployee[] = [];

  public onPage: ((slug: string) => Response | null) | null = null;

  public onSearch: (() => Response) | null = null;

  public constructor(people: FakeEmployee[] = []) {
    this.people = people;
    routeAddress(`${API}.leads.search`, async (request) => {
      this.searches.push(request);
      return this.onSearch?.() ?? this.searchAnswer();
    });
    routeAddress(`${API}.user.posts`, async (request) => {
      this.pages.push(request);
      const profile = new URL(request.url).searchParams.get("profile") ?? "";
      const slug = profile.replace("https://www.linkedin.com/in/ACwAA", "");
      const person = this.people.find((employee) => employee.slug === slug);
      return this.onPage?.(slug) ?? tregPage(person === undefined ? [] : postsOf(person));
    });
  }

  public read(): string[] {
    return this.pages.map(({ url }) =>
      (new URL(url).searchParams.get("profile") ?? "").replace(/^.*ACwAA/, ""),
    );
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
