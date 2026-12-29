import { afterEach, describe, expect, it, vi } from "vitest";
import { reportError } from "../../src/lib/error-reporting";
import {
  safeGetItem,
  safeRemoveItem,
  safeSessionGetItem,
  safeSessionKeys,
  safeSessionRemoveItem,
  safeSessionSetItem,
  safeSetItem,
} from "../../src/lib/storage";
import { answerDraftKey } from "../../src/lib/storage-keys";

vi.mock("../../src/lib/error-reporting");

const KEY = "huglead_test_key";

class MemoryStorage {
  private readonly values = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  public removeItem(key: string): void {
    this.values.delete(key);
  }
}

class BlockedStorage {
  public getItem(): string | null {
    throw new Error("blocked");
  }

  public setItem(): void {
    throw new Error("blocked");
  }

  public removeItem(): void {
    throw new Error("blocked");
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(reportError).mockClear();
});

describe("local storage helpers", () => {
  it("do nothing and read null on the server", () => {
    safeSetItem(KEY, "1");
    safeRemoveItem(KEY);

    expect(safeGetItem(KEY)).toBeNull();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("write, read and remove a value in the browser", () => {
    vi.stubGlobal("window", { localStorage: new MemoryStorage() });

    safeSetItem(KEY, "1");
    expect(safeGetItem(KEY)).toBe("1");

    safeRemoveItem(KEY);
    expect(safeGetItem(KEY)).toBeNull();
  });

  it("read null and report when storage is blocked", () => {
    vi.stubGlobal("window", { localStorage: new BlockedStorage() });

    safeSetItem(KEY, "1");
    safeRemoveItem(KEY);

    expect(safeGetItem(KEY)).toBeNull();
    expect(reportError).toHaveBeenCalledTimes(3);
  });
});

describe("session storage helpers", () => {
  it("do nothing and read null on the server", () => {
    safeSessionSetItem(KEY, "1");
    safeSessionRemoveItem(KEY);

    expect(safeSessionGetItem(KEY)).toBeNull();
    expect(safeSessionKeys()).toEqual([]);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("write, read and remove a value in the browser", () => {
    vi.stubGlobal("window", { sessionStorage: new MemoryStorage() });

    safeSessionSetItem(KEY, "1");
    expect(safeSessionGetItem(KEY)).toBe("1");

    safeSessionRemoveItem(KEY);
    expect(safeSessionGetItem(KEY)).toBeNull();
  });

  it("read null and report when storage is blocked", () => {
    vi.stubGlobal("window", { sessionStorage: new BlockedStorage() });

    safeSessionSetItem(KEY, "1");
    safeSessionRemoveItem(KEY);

    expect(safeSessionGetItem(KEY)).toBeNull();
    expect(reportError).toHaveBeenCalledTimes(3);
  });

  it("list no keys and report when the browser refuses any access", () => {
    vi.stubGlobal("window", {
      get sessionStorage() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });

    expect(safeSessionKeys()).toEqual([]);
    expect(reportError).toHaveBeenCalledOnce();
  });

  it("report a fixed label for an answer draft, never its key or what the browser said", () => {
    const place = { channel: "email", leadId: "lead-7", organizationId: "org-7", userId: "user-7" };
    const key = answerDraftKey(place);
    const refuse = (words: string) => () => {
      throw new DOMException(`${words} '${key}'`, "QuotaExceededError");
    };
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: () => {
          throw key;
        },
        removeItem: refuse("Failed to remove"),
        setItem: refuse("Setting the value of"),
      },
    });

    safeSessionSetItem(key, "Sure");
    safeSessionRemoveItem(key);
    safeSessionGetItem(key);

    const reports = vi.mocked(reportError).mock.calls;
    expect(reports.map(([, options]) => options?.extra)).toEqual(
      ["set", "remove", "get"].map((stage) => ({
        key: "huglead_answer_draft_v1",
        stage: `sessionStorage-${stage}`,
      })),
    );
    expect(reports.map(([err]) => String(err))).toEqual([
      "Error: QuotaExceededError for an answer draft",
      "Error: QuotaExceededError for an answer draft",
      "Error: Error for an answer draft",
    ]);

    for (const [err] of reports) {
      expect(err).not.toHaveProperty("cause");
    }
  });
});
