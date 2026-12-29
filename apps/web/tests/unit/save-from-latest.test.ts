import { errors, httpStatus } from "@huglead/shared/constants";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import { saveFromLatest } from "../../src/lib/save-from-latest";

const OUTDATED = new ApiError(errors.CAMPAIGN_CHANGED, httpStatus.PRECONDITION_FAILED);
const MOST_TRIES = 4;

interface Stored {
  names: string[];
  version: number;
}

function openStore() {
  let stored: Stored = { names: ["first"], version: 1 };

  return {
    changesFrom: ({ names }: Stored) => (names.includes("mine") ? null : [...names, "mine"]),
    read: () => stored,
    readLatest: () => Promise.resolve(stored),
    send: vi.fn((names: string[], version: number) => {
      if (version !== stored.version) {
        return Promise.reject(OUTDATED);
      }

      stored = { names, version: version + 1 };
      return Promise.resolve(stored);
    }),
    storeElsewhere: (names: string[]) => {
      stored = { names, version: stored.version + 1 };
    },
  };
}

describe("saveFromLatest", () => {
  it("sends the change made from what is stored now, with its version", async () => {
    const store = openStore();

    await expect(saveFromLatest(store)).resolves.toEqual({ names: ["first", "mine"], version: 2 });
    expect(store.send).toHaveBeenCalledExactlyOnceWith(["first", "mine"], 1);
  });

  it("sends nothing when the change is stored already", async () => {
    const store = openStore();
    store.storeElsewhere(["first", "mine"]);

    await expect(saveFromLatest(store)).resolves.toEqual(store.read());
    expect(store.send).not.toHaveBeenCalled();
  });

  it("starts again from a change that was stored in between, so both are kept", async () => {
    const store = openStore();
    store.send.mockImplementationOnce(() => {
      store.storeElsewhere(["first", "theirs"]);
      return Promise.reject(OUTDATED);
    });

    await saveFromLatest(store);

    expect(store.read().names).toEqual(["first", "theirs", "mine"]);
  });

  it("fails with the refusal when the read after it gets no answer", async () => {
    const store = openStore();
    store.send.mockRejectedValue(OUTDATED);
    const readLatest = vi
      .fn<typeof store.readLatest>()
      .mockImplementationOnce(store.readLatest)
      .mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(saveFromLatest({ ...store, readLatest })).rejects.toBe(OUTDATED);
    expect(store.send).toHaveBeenCalledOnce();
  });

  it.each([
    ["after a few tries when it is outdated every time", OUTDATED, MOST_TRIES],
    ["at once for any other reason", new ApiError(errors.PRODUCT_BUILDING, httpStatus.CONFLICT), 1],
    ["at once when it isn't answered", new TypeError("Failed to fetch"), 1],
  ])("gives up %s", async (_case, reason, tries) => {
    const store = openStore();
    store.send.mockRejectedValue(reason);

    await expect(saveFromLatest(store)).rejects.toBe(reason);
    expect(store.send).toHaveBeenCalledTimes(tries);
  });
});
