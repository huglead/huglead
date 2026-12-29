import { time } from "@huglead/shared/constants";
import {
  type SendingAccountDto,
  type SendingAccountState,
  SendingAccountStateSchema,
} from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { readSendingReturn, sendingAccountView, sendingPollMs } from "../../src/lib/sending";

const FAILED = "That didn't work. Try again.";

function account(state: SendingAccountState, isSlow = false): SendingAccountDto {
  return { id: null, kind: "linkedin", state, name: null, isSlow };
}

function returned(query: string) {
  return readSendingReturn(new URLSearchParams(query));
}

describe("readSendingReturn", () => {
  it("reads nothing from the address of an ordinary visit", () => {
    expect(returned("")).toBeNull();
    expect(returned("provider=linkedin")).toBeNull();
  });

  it("reads the login to confirm", () => {
    expect(returned("account_id=acc_1&provider=linkedin&state=s_1")).toEqual({
      confirmation: { accountId: "acc_1", state: "s_1" },
      problem: null,
    });
  });

  it.each([
    [
      "api/already_exists",
      "This account is already connected to Huglead, maybe in another organization.",
    ],
    [
      "provider/account_mismatch",
      "Log in with the same account as before, or disconnect it first.",
    ],
    ["provider/invalid_credentials", FAILED],
    ["", FAILED],
  ])("says what went wrong after %s, with or without a state", (type, problem) => {
    const query = new URLSearchParams({ error_type: type, error_detail: "acc_other" }).toString();

    for (const address of [query, `${query}&state=s_1`, `${query}&state=s_1&account_id=acc_1`]) {
      expect(returned(address)).toEqual({ confirmation: null, problem });
    }
  });

  it.each(["state=s_1", "account_id=acc_1", "state=&account_id="])(
    "says that it didn't work when only half of a login came back: %s",
    (query) => {
      expect(returned(query)).toEqual({ confirmation: null, problem: FAILED });
    },
  );
});

describe("sendingAccountView", () => {
  it("offers a login only where it helps, and a way out of every connected account", () => {
    const actions = SendingAccountStateSchema.options.map((state) => [
      state,
      sendingAccountView(account(state), true).actions,
    ]);

    expect(Object.fromEntries(actions)).toEqual({
      not_connected: ["Connect"],
      connecting: [],
      connected: ["Disconnect"],
      signed_out: ["Reconnect", "Disconnect"],
      unreachable: ["Disconnect"],
      unavailable: ["Disconnect"],
    });
  });

  it("offers only the way out where the organization has no plan", () => {
    expect(sendingAccountView(account("not_connected"), false).actions).toEqual([]);
    expect(sendingAccountView(account("connected"), false).actions).toEqual(["Disconnect"]);
    expect(sendingAccountView(account("signed_out"), false).actions).toEqual(["Disconnect"]);
  });

  it("says that connecting takes long only once it does", () => {
    expect(sendingAccountView(account("connecting"), true).note).toBeNull();
    expect(sendingAccountView(account("connecting", true), true)).toMatchObject({
      note: "This is taking longer than usual. You can leave this page open.",
      status: "Connecting…",
    });
  });
});

describe("sendingPollMs", () => {
  it("asks every three seconds while an account is connecting", () => {
    const accounts = [account("connected"), account("connecting")];

    expect(sendingPollMs({ status: "on", accepted: [], accounts })).toBe(3 * time.ONE_SECOND);
  });

  it("watches slowly otherwise, and never once the feature is off", () => {
    const slow = sendingPollMs({ status: "on", accepted: [], accounts: [account("connected")] });

    expect(slow).toBeLessThanOrEqual(time.ONE_MINUTE);
    expect(slow).toBeGreaterThan(3 * time.ONE_SECOND);
    expect(sendingPollMs({ status: "unavailable" })).toBe(slow);
    expect(sendingPollMs(undefined)).toBe(slow);
    expect(sendingPollMs({ status: "off" })).toBe(false);
  });
});
