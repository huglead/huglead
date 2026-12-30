import {
  errors,
  httpStatus,
  limits,
  writtenNetworks,
  type WrittenNetwork,
} from "@huglead/shared/constants";
import type {
  ContentAccountDto,
  ContentDto,
  ContentNetwork,
  ContentPostDto,
  ContentPostSummaryDto,
  ContentVersionDto,
  NewsStoryDto,
} from "@huglead/shared/dtos";
import {
  CreateContentPostBodySchema,
  UpdateContentPostBodySchema,
  UpdateContentVersionBodySchema,
} from "@huglead/shared/validators";
import { CLINIC_STORY, contentAccount, DESK_STORY } from "./content-fixture";
import { refusal, type Answer } from "./product-api";

interface FakePost extends Pick<ContentPostDto, "hasStoryLink" | "id" | "scheduledAt" | "status"> {
  isDiscarded: boolean;
  storyId: string;
  versions: Map<WrittenNetwork, Omit<ContentVersionDto, "network">>;
}

type FakeTexts = Partial<Record<WrittenNetwork, string | null>>;

const POST_IDS = Array.from({ length: 9 }, (_, index) => `post-${String(index + 1)}`);

export class FakeContent {
  public accounts: ContentAccountDto[];
  public isOn = true;
  public readonly posts: FakePost[] = [];
  public readonly refusals: Response[] = [];
  public stories: NewsStoryDto[] = [CLINIC_STORY, DESK_STORY];

  public constructor(networks: readonly ContentNetwork[] = ["linkedin", "x"]) {
    this.accounts = networks.map((network) => contentAccount(network));
  }

  public get answers(): Record<string, Answer> {
    const onPosts = (method: string, answer: (post: FakePost, body: unknown) => unknown) =>
      Object.fromEntries(
        POST_IDS.map((id): [string, Answer] => [
          `${method} ${id}`,
          async (body) => {
            const post = this.posts.find((one) => one.id === id && !one.isDiscarded);
            const refused = method === "GET" ? undefined : this.refusals.shift();
            return (
              refused ??
              (post === undefined
                ? refusal(errors.NOT_FOUND, httpStatus.NOT_FOUND)
                : answer(post, body))
            );
          },
        ]),
      );

    return {
      ...onPosts("GET", (post) => this.read(post)),
      ...onPosts("PATCH", (post, body) => {
        post.hasStoryLink = UpdateContentPostBodySchema.parse(body).hasStoryLink;
        return {};
      }),
      ...onPosts("DELETE", (post) => {
        post.isDiscarded = true;
        return {};
      }),
      "GET content": async () => this.content,
      "GET news": async () => ({ status: "ready", stories: this.stories }),
      "GET posts": async () => this.list(),
      "PATCH linkedin": async (body, _search, _stored, path) => this.saveText(path, body),
      "PATCH x": async (body, _search, _stored, path) => this.saveText(path, body),
      "POST accounts": async () => ({ link: "https://login.test/start" }),
      "POST posts": async (body) => this.refusals.shift() ?? this.create(body),
      "POST restore": async (_body, _search, _stored, path) => {
        const post = this.postAt(path);
        const refused = this.refusals.shift();
        post.isDiscarded = refused !== undefined;
        return refused ?? {};
      },
      "POST write": async (_body, _search, _stored, path) => {
        const post = this.postAt(path);
        const refused = this.refusals.shift();

        if (refused === undefined) {
          post.versions.set(this.networkAt(path), { state: "writing", text: "" });
        }

        return refused ?? this.read(post);
      },
    };
  }

  public add({ id: storyId }: NewsStoryDto, texts: FakeTexts = {}): FakePost {
    const post: FakePost = {
      hasStoryLink: true,
      id: POST_IDS[this.posts.length] ?? "",
      isDiscarded: false,
      scheduledAt: "2026-12-31T09:00:00.000Z",
      status: "draft",
      storyId,
      versions: new Map(
        writtenNetworks.flatMap((network) => {
          const text = texts[network];
          return text === undefined
            ? []
            : [[network, { state: text === null ? "failed" : "ready", text: text ?? "" }]];
        }),
      ),
    };
    this.posts.unshift(post);
    return post;
  }

  public finish(network: WrittenNetwork, text: string | null, post = this.posts[0]): void {
    post?.versions.set(network, { state: text === null ? "failed" : "ready", text: text ?? "" });
  }

  private get content(): ContentDto {
    return {
      status: "on",
      isOn: this.isOn,
      connecting: "available",
      accounts: this.accounts,
      draftCount: this.list().length,
    };
  }

  private create(body: unknown): unknown {
    const { scheduledAt, storyId } = CreateContentPostBodySchema.parse(body);
    const story = this.stories.find(({ id }) => id === storyId);
    const networks = writtenNetworks.filter((network) =>
      this.accounts.some((account) => account.network === network),
    );

    if (story === undefined) {
      return refusal(errors.NOT_FOUND, httpStatus.NOT_FOUND);
    }

    if (networks.length === 0) {
      return refusal(errors.CONTENT_ACCOUNT_REQUIRED, httpStatus.CONFLICT);
    }

    if (this.posts.length >= limits.MAX_CONTENT_WRITINGS_PER_DAY) {
      return refusal(errors.CONTENT_WRITING_LIMIT_REACHED, httpStatus.TOO_MANY_REQUESTS);
    }

    const post = this.add(story);
    post.scheduledAt = scheduledAt;
    networks.forEach((network) => post.versions.set(network, { state: "writing", text: "" }));

    return this.read(post);
  }

  private storyOf({ storyId }: FakePost): NewsStoryDto {
    return this.stories.find(({ id }) => id === storyId) ?? CLINIC_STORY;
  }

  private versionsOf({ versions }: FakePost): ContentVersionDto[] {
    const networks = writtenNetworks.filter(
      (network) =>
        this.accounts.some((account) => account.network === network) ||
        (this.accounts.length === 0 && versions.has(network)),
    );

    return networks.map((network) => ({
      network,
      ...(versions.get(network) ?? { state: "missing", text: "" }),
    }));
  }

  private summary(post: FakePost): ContentPostSummaryDto {
    const { hasStoryLink, id, scheduledAt, status } = post;
    const { id: storyId, photoUrl, publisher, title } = this.storyOf(post);
    const versions = this.versionsOf(post);

    return {
      id,
      hasStoryLink,
      scheduledAt,
      status,
      story: { id: storyId, photoUrl, publisher, title },
      versions: versions.map(({ network, state }) => ({ network, state })),
      words: versions.find(({ state }) => state === "ready")?.text ?? null,
    };
  }

  private list(): ContentPostSummaryDto[] {
    return this.posts.filter(({ isDiscarded }) => !isDiscarded).map((post) => this.summary(post));
  }

  private read(post: FakePost): ContentPostDto {
    const { hasStoryLink, id, scheduledAt, status, storyId } = post;

    return {
      id,
      hasStoryLink,
      scheduledAt,
      status,
      story: { ...this.storyOf(post), url: "https://www.clinictimes.example/story" },
      storyPosts: this.list().filter(({ story }) => story.id === storyId),
      versions: this.versionsOf(post),
    };
  }

  private postAt(path = ""): FakePost {
    const post = this.posts.find(({ id }) => path.split("/").includes(id));

    if (post === undefined) {
      throw new Error(`No post at ${path}`);
    }

    return post;
  }

  private networkAt(path = ""): WrittenNetwork {
    return path.includes("/versions/x") ? "x" : "linkedin";
  }

  private saveText(path: string | undefined, body: unknown): unknown {
    const refused = this.refusals.shift();
    const { text } = UpdateContentVersionBodySchema.parse(body);

    if (refused === undefined) {
      this.finish(this.networkAt(path), text, this.postAt(path));
    }

    return refused ?? {};
  }
}
