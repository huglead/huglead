import type { KVNamespace } from "@cloudflare/workers-types";
import { GITHUB_REPOSITORY, time } from "@huglead/shared/constants";
import * as z from "zod";
import { serverEnv } from "../env/server";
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

class StarCountUnavailableError extends Error {
  public override readonly name = "StarCountUnavailableError";
}

async function requestRepository(): Promise<unknown> {
  let response: Response;

  try {
    response = await fetch(REPOSITORY_API_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "huglead-web" },
      signal: AbortSignal.timeout(time.FIVE_SECONDS),
    });

    if (response.ok) {
      return await response.json();
    }
  } catch (err) {
    throw new StarCountUnavailableError("GitHub did not answer", { cause: err });
  }

  throw new StarCountUnavailableError(`GitHub answered ${response.status}`);
}

async function fetchStarCount(): Promise<number> {
  const repository = repositorySchema.safeParse(await requestRepository());

  if (!repository.success) {
    throw new StarCountUnavailableError("GitHub answered without a star count");
  }

  return repository.data.stargazers_count;
}

async function refreshStarCount(
  store: KVNamespace,
  lastGood: number | null,
): Promise<number | null> {
  try {
    const count = await fetchStarCount();
    const stored: StoredCount = { checkedAt: Date.now(), count };
    await store.put(STORE_KEY, JSON.stringify(stored));

    return count;
  } catch (err) {
    if (err instanceof StarCountUnavailableError) {
      console.warn(`The star count was not refreshed: ${err.message}`);
      return lastGood;
    }

    throw err;
  }
}

export async function loadStarCount(): Promise<number | null> {
  const store = workerEnv()?.NEXT_INC_CACHE_KV;

  if (store === undefined) {
    return serverEnv.STAR_COUNT ?? null;
  }

  const stored = storedCountSchema.safeParse(await store.get(STORE_KEY, "json")).data;

  return stored !== undefined && Date.now() - stored.checkedAt < time.ONE_DAY
    ? stored.count
    : refreshStarCount(store, stored?.count ?? null);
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
