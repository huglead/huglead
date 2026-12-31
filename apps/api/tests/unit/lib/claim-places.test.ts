import { time } from "@huglead/shared/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimPlaces,
  placeFreesAt,
  releasePlaces,
  releasePlacesOf,
} from "../../../src/lib/claim-places.js";
import { durableObjectCalls, resetCloudflareFakes } from "../../helpers/cloudflare-workers.js";
import { failNextObjectCall, serveDurableObjects } from "../../helpers/durable-objects.js";

const LIMIT = { count: 20, key: "sending:email:ada", lifetimeMs: time.ONE_DAY };

async function take(count: number): Promise<void> {
  for (let place = 0; place < count; place += 1) {
    await claimPlaces([LIMIT], { id: `earlier-${String(place)}` });
  }

  durableObjectCalls.length = 0;
}

function calls(action: string): string[] {
  return durableObjectCalls.filter((call) => call.action === action).map(({ name }) => name);
}

beforeEach(() => {
  resetCloudflareFakes();
  serveDurableObjects();
});

describe("claimPlaces", () => {
  it("reads every place at the same time, then claims the first free one alone", async () => {
    await take(14);

    const claiming = claimPlaces([LIMIT], { id: "fifteenth" });
    expect(calls("read")).toHaveLength(LIMIT.count);

    await expect(claiming).resolves.toMatchObject({ keys: [`${LIMIT.key}:15`] });
    expect(calls("claim")).toEqual([`${LIMIT.key}:15`]);
  });

  it("claims nothing once every place is taken", async () => {
    await take(LIMIT.count);

    await expect(claimPlaces([LIMIT], { id: "too-many" })).resolves.toBeNull();
    expect(calls("claim")).toEqual([]);
  });

  it("goes on to the next free place when another press was faster", async () => {
    const claimed = await Promise.all(
      Array.from({ length: LIMIT.count + 1 }, async (_, place) =>
        claimPlaces([LIMIT], { id: `press-${String(place)}` }),
      ),
    );

    expect(new Set(claimed.flatMap((places) => places?.keys ?? [])).size).toBe(LIMIT.count);
    expect(claimed.filter((places) => places === null)).toHaveLength(1);
  });

  it("gives back what it took when a later limit can't be read", async () => {
    const other = { ...LIMIT, key: "sending:email:everyone" };
    failNextObjectCall({ action: "read", name: `${other.key}:1` });

    await expect(claimPlaces([LIMIT, other], { id: "press" })).rejects.toThrow(
      "could not be reached",
    );

    expect(calls("release")).toEqual([`${LIMIT.key}:1`]);
  });

  it("frees a place that is given back", async () => {
    await take(LIMIT.count - 1);
    const last = await claimPlaces([LIMIT], { id: "last" });
    await expect(claimPlaces([LIMIT], { id: "next" })).resolves.toBeNull();

    await releasePlaces(last ?? { keys: [], value: "" });

    await expect(claimPlaces([LIMIT], { id: "next" })).resolves.toMatchObject({
      keys: [`${LIMIT.key}:20`],
    });
  });

  it("frees the place of one holder for somebody who only knows its id", async () => {
    await take(LIMIT.count);

    await releasePlacesOf(LIMIT, "earlier-7");
    await releasePlacesOf(LIMIT, "nobody");

    expect(calls("release")).toEqual([`${LIMIT.key}:8`]);
    await expect(claimPlaces([LIMIT], { id: "next" })).resolves.toMatchObject({
      keys: [`${LIMIT.key}:8`],
    });
    await expect(claimPlaces([LIMIT], { id: "too-many" })).resolves.toBeNull();
  });
});

describe("placeFreesAt", () => {
  const NOW = new Date("2026-12-28T12:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is now while a place is free", async () => {
    await take(LIMIT.count - 1);

    await expect(placeFreesAt(LIMIT)).resolves.toEqual(NOW);
  });

  it("is a day after the oldest place was taken once all are", async () => {
    await take(1);
    vi.setSystemTime(NOW.getTime() + time.ONE_HOUR);
    await take(LIMIT.count - 1);

    await expect(placeFreesAt(LIMIT)).resolves.toEqual(new Date(NOW.getTime() + time.ONE_DAY));
  });
});
