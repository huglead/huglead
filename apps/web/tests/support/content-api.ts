import { contentNetworks, errors, httpStatus, limits } from "@huglead/shared/constants";
import type {
  ContentAccountDto,
  ContentDto,
  ContentNetwork,
  ContentPostDto,
  ContentPostSummaryDto,
  ContentVersionDto,
  ContentVersionState,
  NewsStoryDto,
} from "@huglead/shared/dtos";
import { canPostAt } from "@huglead/shared/utils";
import {
  CreateContentPostBodySchema,
  ScheduleContentPostBodySchema,
  UpdateContentBodySchema,
  UpdateContentPostBodySchema,
  UpdateContentVersionBodySchema,
} from "@huglead/shared/validators";
import { CLINIC_STORY, contentAccount, DESK_STORY } from "./content-fixture";
import { refusal, type Answer } from "./product-api";

type StoredVersion = Omit<ContentVersionDto, "network">;

interface FakePost extends Pick<ContentPostDto, "hasStoryLink" | "id" | "scheduledAt" | "status"> {
  isDiscarded: boolean;
  isMissed: boolean;
  networks: readonly ContentNetwork[];
  storyId: string;
  versions: Map<ContentNetwork, StoredVersion>;
}

type FakeTexts = Partial<Record<ContentNetwork, string | null>>;

function versionOf(state: ContentVersionState, text: string | null = null): StoredVersion {
  return { failure: null, failureDetail: null, postUrl: null, state, text: text ?? "" };
}

function writtenVersion(text: string | null): StoredVersion {
  return versionOf(text === null ? "failed" : "ready", text);
}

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
      "PATCH content": async (body) => {
        const refused = this.refusals.shift();
        this.isOn = refused === undefined ? UpdateContentBodySchema.parse(body).isOn : this.isOn;
        return refused ?? this.content;
      },
      "PATCH linkedin": async (body, _search, _stored, path) => this.saveText(path, body),
      "PATCH x": async (body, _search, _stored, path) => this.saveText(path, body),
      "POST accounts": async () => ({ link: "https://login.test/start" }),
      "POST posts": async (body) => this.refusals.shift() ?? this.create(body),
      "POST publish": async (_body, _search, _stored, path) => {
        const post = this.postAt(path);
        return this.refusals.shift() ?? this.publish(post);
      },
      "POST restore": async (_body, _search, _stored, path) => {
        const post = this.postAt(path);
        const refused = this.refusals.shift();
        post.isDiscarded = refused !== undefined;
        return refused ?? {};
      },
      "POST schedule": async (body, _search, _stored, path) => {
        const post = this.postAt(path);
        const { scheduledAt } = ScheduleContentPostBodySchema.parse(body);
        const isPassed = !canPostAt(new Date(scheduledAt), new Date());
        const refused = isPassed
          ? refusal(errors.INVALID_DATA, httpStatus.BAD_REQUEST)
          : this.refusals.shift();
        return refused ?? this.schedule(post, scheduledAt);
      },
      "POST send": async (_body, _search, _stored, path) => {
        const post = this.postAt(path);
        const refused = this.refusals.shift();

        if (refused === undefined) {
          this.settle(this.networkAt(path), { failure: null, state: "sending" }, post);
        }

        return refused ?? this.read(post);
      },
      "POST unschedule": async (_body, _search, _stored, path) => {
        const post = this.postAt(path);
        const refused = this.refusals.shift();
        post.status = refused === undefined ? "draft" : post.status;
        return refused ?? this.read(post);
      },
      "POST write": async (_body, _search, _stored, path) => {
        const post = this.postAt(path);
        const refused = this.refusals.shift();

        if (refused === undefined) {
          post.versions.set(this.networkAt(path), versionOf("writing"));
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
      isMissed: false,
      networks: [],
      scheduledAt: "2026-12-31T09:00:00.000Z",
      status: "draft",
      storyId,
      versions: new Map(
        contentNetworks.flatMap((network) => {
          const text = texts[network];
          return text === undefined ? [] : [[network, writtenVersion(text)]];
        }),
      ),
    };
    this.posts.unshift(post);
    return post;
  }

  public addOut(
    story: NewsStoryDto,
    leftAt: string,
    versions: Partial<Record<ContentNetwork, Partial<StoredVersion>>>,
  ): FakePost {
    const post = this.add(story);
    post.scheduledAt = leftAt;
    post.status = "out";
    contentNetworks.forEach((network) => {
      if (versions[network] !== undefined) {
        post.versions.set(network, { ...versionOf("posted", "Sent."), ...versions[network] });
      }
    });

    return post;
  }

  public finish(network: ContentNetwork, text: string | null, post = this.posts[0]): void {
    post?.versions.set(network, writtenVersion(text));
  }

  public settle(
    network: ContentNetwork,
    changes: Partial<StoredVersion>,
    post = this.posts[0],
  ): void {
    const version = post?.versions.get(network) ?? versionOf("missing");
    post?.versions.set(network, { ...version, ...changes });
  }

  public publish(post: FakePost): ContentPostDto {
    post.scheduledAt = new Date().toISOString();
    post.status = "out";

    for (const [network, version] of [...post.versions]) {
      if (version.state === "ready") {
        this.settle(network, { state: "sending" }, post);
      } else {
        post.versions.delete(network);
      }
    }

    return this.read(post);
  }

  public schedule(post: FakePost, scheduledAt: string): ContentPostDto {
    post.networks =
      post.status === "draft" ? this.accounts.map(({ network }) => network) : post.networks;
    post.isMissed = false;
    post.scheduledAt = scheduledAt;
    post.status = "scheduled";

    return this.read(post);
  }

  private get content(): ContentDto {
    return {
      status: "on",
      isOn: this.isOn,
      connecting: "available",
      accounts: this.accounts,
      draftCount: this.list().filter(({ status }) => status === "draft").length,
    };
  }

  private create(body: unknown): unknown {
    const { scheduledAt, storyId } = CreateContentPostBodySchema.parse(body);
    const story = this.stories.find(({ id }) => id === storyId);
    const networks = contentNetworks.filter((network) =>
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
    post.hasStoryLink = false;
    post.scheduledAt = scheduledAt;
    networks.forEach((network) => post.versions.set(network, versionOf("writing")));

    return this.read(post);
  }

  private storyOf({ storyId }: FakePost): NewsStoryDto {
    return this.stories.find(({ id }) => id === storyId) ?? CLINIC_STORY;
  }

  private versionsOf({ networks, status, versions }: FakePost): ContentVersionDto[] {
    const written = contentNetworks.filter((network) => versions.has(network));
    const connected = contentNetworks.filter((network) =>
      this.accounts.some((account) => account.network === network),
    );
    const meantFor =
      status === "scheduled" ? written.filter((network) => networks.includes(network)) : written;
    const left = status === "draft" ? connected : meantFor.filter((one) => connected.includes(one));

    return (status === "out" || left.length === 0 ? meantFor : left).map((network) => ({
      network,
      ...(versions.get(network) ?? versionOf("missing")),
    }));
  }

  private summary(post: FakePost): ContentPostSummaryDto {
    const { hasStoryLink, id, isMissed, scheduledAt, status } = post;
    const { id: storyId, photoUrl, publisher, title } = this.storyOf(post);
    const versions = this.versionsOf(post);

    return {
      id,
      hasStoryLink,
      isMissed,
      scheduledAt,
      status,
      story: { id: storyId, photoUrl, publisher, title },
      versions: versions.map(({ network, state }) => ({ network, state })),
      words: versions.find(({ text }) => text !== "")?.text ?? null,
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

  private networkAt(path = ""): ContentNetwork {
    return path.includes("/versions/x") ? "x" : "linkedin";
  }

  private saveText(path: string | undefined, body: unknown): unknown {
    const refused = this.refusals.shift();
    const { text } = UpdateContentVersionBodySchema.parse(body);

    if (refused === undefined) {
      this.settle(this.networkAt(path), { text }, this.postAt(path));
    }

    return refused ?? {};
  }
}
