import { SignalSource } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import { engineConstants } from "../../../src/engine/constants.js";

describe("engineConstants", () => {
  it.each(Object.values(SignalSource))(
    "polls %s on a cadence step by default and at its fastest, so it can move one step at a time",
    (source) => {
      const steps: readonly number[] = engineConstants.intervalStepsMinutes;
      const defaultStep = steps.indexOf(engineConstants.defaultIntervalMinutes[source]);
      const fastestStep = steps.indexOf(engineConstants.fastestIntervalMinutes[source]);

      expect(defaultStep).toBeGreaterThanOrEqual(0);
      expect(fastestStep).toBeGreaterThanOrEqual(defaultStep);
    },
  );

  it("pays at most $0.08 for a contact and $10 for all of an organization in 30 days", () => {
    const { contact, email, employee } = engineConstants.contactSearch;

    expect(contact).toMatchObject({ maxCostMicros: 80_000, monthlyMaxMicros: 10_000_000 });
    expect(email).toMatchObject({
      maxCostMicros: 8_000,
      monthlyMaxMicros: 10_000_000,
      operation: contact.operation,
    });
    expect(employee).toMatchObject({ maxCostMicros: 40_000, monthlyMaxMicros: 5_000_000 });
  });

  it("gives up on an email before its search counts as lost", () => {
    const { emailTimeoutMs, requestLifetimeMs } = engineConstants.contactSearch;

    expect(emailTimeoutMs).toBeGreaterThan(55 * time.ONE_SECOND);
    expect(emailTimeoutMs).toBeLessThan(requestLifetimeMs);
  });
});
