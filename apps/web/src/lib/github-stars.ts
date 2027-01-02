import type { KVNamespace } from "@cloudflare/workers-types";
import { GITHUB_REPOSITORY, time } from "@huglead/shared/constants";
import * as z from "zod";
import { serverEnv } from "../env/server";
import { reportError } from "./error-reporting";
import { workerEnv } from "./worker-env";

const REPOSITORY_API_URL = `https://api.github.com/repos/${GITHUB_REPOSITORY}`;
const STORE_KEY = "github-star-count";

const starCountSchema = z.int().nonnegative();
const repositorySchema = z.object({ stargazers_count: starCountSchema });
const storedCountSchema = z.object({ checkedAt: z.number(), count: starCountSchema });

type StoredCount = z.infer<typeof storedCountSchema>;

const compactNumber = new Intl.NumberFormat("en-US", {
  notation: "compact",
  roundingMode: "trunc",
});

async function requestStarCount(): Promise<number | null> {
  try {
    const response = await fetch(REPOSITORY_API_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "huglead-web" },
      signal: AbortSignal.timeout(time.FIVE_SECONDS),
    });
    const repository = repositorySchema.safeParse(response.ok ? await response.json() : null);

    if (repository.success) {
      return repository.data.stargazers_count;
    }

    console.warn(`No star count from GitHub, which answered ${response.status}`);
  } catch (err) {
    console.warn("No star count from GitHub, which did not answer", err);
  }

  return null;
}

async function readStoredCount(store: KVNamespace): Promise<StoredCount | undefined> {
  try {
    return storedCountSchema.safeParse(await store.get(STORE_KEY, "json")).data;
  } catch (err) {
    reportError(err, { extra: { storeKey: STORE_KEY } });
    return undefined;
  }
}

async function storeCount(store: KVNamespace, count: number): Promise<void> {
  const stored: StoredCount = { checkedAt: Date.now(), count };

  try {
    await store.put(STORE_KEY, JSON.stringify(stored));
  } catch (err) {
    reportError(err, { extra: { storeKey: STORE_KEY } });
  }
}

export async function loadStarCount(): Promise<number | null> {
  const store = workerEnv()?.NEXT_INC_CACHE_KV;

  if (store === undefined) {
    return serverEnv.STAR_COUNT ?? null;
  }

  const stored = await readStoredCount(store);

  if (stored !== undefined && Date.now() - stored.checkedAt < time.ONE_DAY) {
    return stored.count;
  }

  const count = await requestStarCount();

  if (count === null) {
    return stored?.count ?? null;
  }

  await storeCount(store, count);

  return count;
}

export function formatStarCount(count: number): string {
  return compactNumber.format(count).toLowerCase();
}

export function starButtonLabel(count: number | null): string {
  const action = "Star Huglead on GitHub";

  return count === null
    ? action
    : `${action}, ${formatStarCount(count)} ${count === 1 ? "star" : "stars"}`;
}
