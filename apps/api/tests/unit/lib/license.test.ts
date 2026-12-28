import { time } from "@huglead/shared/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { reportError, signer } = await vi.hoisted(async () => ({
  reportError: vi.fn<typeof import("../../../src/lib/error-reporting.js").reportError>(),
  signer: (await import("../../helpers/license-keys.js")).newLicenseSigner(),
}));

vi.mock("../../../src/constants/license.constant.js", () => ({
  LICENSE_PUBLIC_KEY: signer.publicKey,
}));

vi.mock("../../../src/lib/error-reporting.js", () => ({ reportError }));

const LAST_MOMENT = new Date("2027-03-01T23:59:59.999Z");

async function startWorker(licenseKey: string | undefined) {
  vi.stubEnv("LICENSE_KEY", licenseKey);
  const { licenseState } = await import("../../../src/lib/license.js");

  return licenseState;
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: LAST_MOMENT, toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  reportError.mockReset();
});

describe("licenseState", () => {
  it.each([
    ["no key", undefined],
    ["a blank key", " \n"],
  ])("reports nothing for %s", async (_case, licenseKey) => {
    const licenseState = await startWorker(licenseKey);

    await expect(licenseState()).resolves.toEqual({ status: "missing" });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("lets a key count through its last day in UTC, and reports the end of it once", async () => {
    const licenseState = await startWorker(`${signer.issue({ expiresOn: "2027-03-01" })}\n`);

    await expect(licenseState()).resolves.toEqual({ status: "valid" });
    expect(reportError).not.toHaveBeenCalled();

    vi.setSystemTime(LAST_MOMENT.getTime() + 1);
    const expired = { status: "expired", expiresOn: "2027-03-01" };
    await expect(Promise.all([licenseState(), licenseState()])).resolves.toEqual([
      expired,
      expired,
    ]);
    vi.setSystemTime(LAST_MOMENT.getTime() + time.ONE_WEEK);
    await expect(licenseState()).resolves.toEqual(expired);

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error("The key in LICENSE_KEY has expired, so the limits on leads and campaigns hold"),
      { extra: { expiresOn: "2027-03-01" } },
    );
  });

  it.each([
    ["was cut off", signer.issue().slice(0, -5)],
    ["was signed for something that is no JSON", signer.sign("Acme Studio")],
    ["is no key at all", "secret-1"],
  ])("reports a key that %s once, without the key", async (_case, licenseKey) => {
    const licenseState = await startWorker(licenseKey);
    const invalid = { status: "invalid", expiresOn: null };

    await expect(licenseState()).resolves.toEqual(invalid);
    await expect(licenseState()).resolves.toEqual(invalid);

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error("The key in LICENSE_KEY isn't valid, so the limits on leads and campaigns hold"),
      { extra: { expiresOn: null } },
    );
    expect(reportError.mock.lastCall?.[0]).not.toHaveProperty("cause");
  });

  it("asks nobody whether a key is valid", async () => {
    const request = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", request);

    for (const licenseKey of [signer.issue(), signer.issue().slice(1)]) {
      vi.resetModules();
      const licenseState = await startWorker(licenseKey);
      await licenseState();
    }

    expect(request).not.toHaveBeenCalled();
  });
});
