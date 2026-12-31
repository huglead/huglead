import { errors } from "@huglead/shared/constants";
import type {
  ContentNetwork,
  ContentPostDto,
  ContentPostSummaryDto,
  ContentVersionDto,
  ContentVersionState,
} from "@huglead/shared/dtos";
import { postTextProblem } from "@huglead/shared/utils";
import { ApiError } from "./api-response";
import { type ActiveContent, CONTENT_NETWORK_NAMES } from "./content-accounts";

type SentVersion = Pick<ContentVersionDto, "network" | "state">;

type DraftedVersion = Pick<ContentVersionDto, "network" | "state" | "text">;

export type PostOutcome =
  "draft" | "failed" | "partly" | "posted" | "posting" | "scheduled" | "unsure";

export interface PostPress {
  at: string;
  postId: string;
  status: ContentPostSummaryDto["status"];
}

export interface PostingProblem {
  line: string;
  network: ContentNetwork;
}

export interface SentNews {
  line: string;
  tone: "error" | "success" | "warning";
}

const namesTogether = new Intl.ListFormat("en-US");

export function networkNames(versions: readonly Pick<SentVersion, "network">[]): string {
  return namesTogether.format(versions.map(({ network }) => CONTENT_NETWORK_NAMES[network]));
}

export function postOutcome({
  status,
  versions,
}: Pick<ContentPostSummaryDto, "status" | "versions">): PostOutcome {
  if (status !== "out") {
    return status;
  }

  const states = new Set<ContentVersionState>(versions.map(({ state }) => state));

  if (states.size === 0 || states.has("sending")) {
    return "posting";
  }

  if (states.has("posted")) {
    return states.size === 1 ? "posted" : "partly";
  }

  return states.has("not_sent") ? "failed" : "unsure";
}

export function versionsOnTile({
  status,
  versions,
}: Pick<ContentPostSummaryDto, "status" | "versions">): readonly SentVersion[] {
  const ready = versions.filter(({ state }) => state === "ready");

  return status === "scheduled" && ready.length > 0 ? ready : versions;
}

export function wasNotSent({ versions }: Pick<ContentPostDto, "versions">): boolean {
  return versions.length > 0 && versions.every(({ state }) => state === "not_sent");
}

export function postingProblem(versions: readonly DraftedVersion[]): PostingProblem | null {
  for (const { network, state, text } of versions) {
    const version = `The ${CONTENT_NETWORK_NAMES[network]} version`;

    if (state === "writing") {
      return { line: `${version} is still being written`, network };
    }

    const problem =
      state === "ready" || state === "not_sent" ? postTextProblem(network, text) : null;

    if (problem?.type === "empty") {
      return { line: `${version} is empty`, network };
    }

    if (problem?.type === "too_long") {
      const { over } = problem;
      const excess = `${String(over)} ${over === 1 ? "character" : "characters"}`;
      return { line: `${version} is ${excess} too long`, network };
    }
  }

  return null;
}

function codeOf(err: Error): string | null {
  return err instanceof ApiError ? err.message : null;
}

export function isAlreadyOut(err: Error): boolean {
  return codeOf(err) === errors.CONTENT_ALREADY_OUT;
}

export const ALREADY_OUT = "This post is already going out";

const REASONS: ReadonlyMap<string | null, string> = new Map([
  [errors.CONTENT_ACCOUNT_REQUIRED, "No account is connected"],
  [errors.CONTENT_OFF, "Social posts are off"],
]);

const WITHOUT_POST: ReadonlyMap<string | null, string> = new Map([
  [errors.CONTENT_ALREADY_OUT, ALREADY_OUT],
  [errors.NOT_FOUND, "This post is no longer here."],
]);

function refusedLine(err: Error, versions: readonly DraftedVersion[], outcome: string): string {
  const code = codeOf(err);
  const reason = REASONS.get(code);
  const unready = code === errors.CONTENT_NOT_READY ? postingProblem(versions) : null;

  return (
    WITHOUT_POST.get(code) ??
    unready?.line ??
    (reason === undefined ? `The ${outcome}. Try again.` : `${reason}, so the ${outcome}.`)
  );
}

export function publishProblem(err: Error, versions: readonly DraftedVersion[]): string {
  return refusedLine(err, versions, "post didn't go out");
}

export function scheduleProblem(
  err: Error,
  versions: readonly DraftedVersion[],
  isMove: boolean,
): string {
  if (codeOf(err) === errors.INVALID_DATA) {
    return isMove
      ? "That time has passed, so the post wasn't moved."
      : "That time has passed. Pick another one.";
  }

  return refusedLine(err, versions, isMove ? "time wasn't changed" : "post wasn't scheduled");
}

export function unscheduleProblem(err: Error): string {
  return WITHOUT_POST.get(codeOf(err)) ?? "The post is still scheduled. Try again.";
}

export function sendAgainProblem(
  err: Error,
  network: ContentNetwork,
  versions: readonly DraftedVersion[],
): string {
  return codeOf(err) === errors.CONTENT_ACCOUNT_REQUIRED
    ? `${CONTENT_NETWORK_NAMES[network]} isn't connected any more. Connect it first.`
    : publishProblem(err, versions);
}

export function sentNews(versions: readonly SentVersion[]): SentNews {
  const posted = versions.filter(({ state }) => state === "posted");
  const missed = versions.filter(({ state }) => state !== "posted");
  const isRefused = missed.some(({ state }) => state === "not_sent");

  if (posted.length === 0) {
    return isRefused
      ? { line: "The post didn't go out.", tone: "error" }
      : { line: "Huglead couldn't find out if the post went out.", tone: "warning" };
  }

  const line = `Posted to ${networkNames(posted)}`;

  if (missed.length === 0) {
    return { line, tone: "success" };
  }

  const names = networkNames(missed);

  return {
    line: `${line}. ${isRefused ? `${names} didn't take it.` : `${names} isn't confirmed.`}`,
    tone: "warning",
  };
}

export function sendingFailure(
  { failure, network, state }: Pick<ContentVersionDto, "failure" | "network" | "state">,
  needsAccount: boolean,
): string {
  const name = CONTENT_NETWORK_NAMES[network];

  if (state === "unsure") {
    return `Huglead couldn't find out if this went out. Check ${name} before you post it again.`;
  }

  if (failure === "refused") {
    return `${name} didn't take this post. Change it, then try again.`;
  }

  if (failure === "signed_out") {
    return needsAccount
      ? `${name} needs you to sign in again. Reconnect it, then try again.`
      : `This didn't reach ${name}. It's connected again now, so try again.`;
  }

  return `This didn't reach ${name}. Try again.`;
}

type PressedPost = Pick<ContentPostSummaryDto, "id" | "scheduledAt" | "status">;

function pressed<V extends SentVersion, T extends PressedPost & { versions: V[] }>(
  post: T,
  presses: readonly PostPress[],
): T {
  const press =
    post.status === "out" ? undefined : presses.findLast(({ postId }) => postId === post.id);

  if (press === undefined) {
    return post;
  }

  const { at: scheduledAt, status } = press;

  return status === "out"
    ? {
        ...post,
        scheduledAt,
        status,
        versions: post.versions
          .filter(({ state }) => state === "ready")
          .map((version) => ({ ...version, state: "sending" })),
      }
    : { ...post, scheduledAt, status };
}

export function withPresses(
  posts: ContentPostSummaryDto[],
  presses: readonly PostPress[],
): ContentPostSummaryDto[] {
  return presses.length === 0 ? posts : posts.map((post) => pressed(post, presses));
}

export function withPress(post: ContentPostDto, presses: readonly PostPress[]): ContentPostDto {
  return pressed(post, presses);
}

export function isGoingNowhere(
  { status, versions }: Pick<ContentPostSummaryDto, "status" | "versions">,
  { accounts, isOn }: Pick<ActiveContent, "accounts" | "isOn">,
): boolean {
  return (
    status === "scheduled" &&
    !(isOn && versions.some(({ network }) => accounts.some((one) => one.network === network)))
  );
}
