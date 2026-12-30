import { time } from "@huglead/shared/constants";
import { beforeEach, describe, expect, it } from "vitest";
import { claimPlaces, releasePlaces, releasePlacesOf } from "../../../src/lib/claim-places.js";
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
