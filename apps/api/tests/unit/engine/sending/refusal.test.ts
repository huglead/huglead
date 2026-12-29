import type { LeadMessageFailure } from "@huglead/db";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { failureOf, NotSentError } from "../../../../src/engine/sending/refusal.js";
import { UnipileError } from "../../../../src/engine/vendors/unipile.js";

function refusal(status: number | undefined, type: string | null): UnipileError {
  return new UnipileError("Unipile email_send answered", { status, type });
}

describe("failureOf", () => {
  it.each<[number, string, LeadMessageFailure]>([
    [400, "api/invalid_parameters", "refused"],
    [400, "provider/invalid_parameters", "refused"],
    [403, "provider/usage_limit_reached", "refused"],
    [422, "provider/unprocessable_entity", "refused"],
    [401, "provider/invalid_authorization", "signed_out"],
    [401, "provider/invalid_credentials", "signed_out"],
    [401, "api/expired_authorization", "unavailable"],
    [403, "api/inactive_subscription", "unavailable"],
    [404, "api/resource_not_found", "unavailable"],
    [429, "api/too_many_requests", "unavailable"],
  ])("reads HTTP %i %s as %s", (status, type, failure) => {
    expect(failureOf(refusal(status, type))).toBe(failure);
  });

  it("believes the sender that nothing was sent, even when the answer before was lost", () => {
    const lost = refusal(undefined, null);

    expect(failureOf(new NotSentError("comments_closed"))).toBe("comments_closed");
    expect(failureOf(new NotSentError("unavailable", lost))).toBe("unavailable");
  });

  it.each([
    [429, "provider/too_many_requests"],
    [408, "provider/timeout"],
    [408, "api/request"],
    [422, "provider/processing_timeout"],
    [409, "provider/server_error"],
    [403, null],
    [429, null],
  ])("doesn't take HTTP %i %s for a refusal", (status, type) => {
    expect(failureOf(refusal(status, type))).toBeNull();
  });

  it("never calls it a refusal without an answer that says so", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(undefined),
          fc.integer({ max: 399, min: 200 }),
          fc.integer({ max: 599, min: 500 }),
        ),
        fc.constantFrom(null, "api/internal_error", "provider/unprocessable_entity"),
        (status, type) => {
          expect(failureOf(refusal(status, type))).toBeNull();
        },
      ),
    );
    expect(failureOf(new TypeError("fetch failed"))).toBeNull();
  });
});
