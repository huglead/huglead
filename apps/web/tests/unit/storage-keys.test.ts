import { describe, expect, it } from "vitest";
import { answerDraftKey, organizationPlanActivationPendingKey } from "../../src/lib/storage-keys";

describe("answerDraftKey", () => {
  it("is another one for each member, organization, lead and channel", () => {
    const place = { channel: "email", leadId: "l_1", organizationId: "o_1", userId: "u_1" };
    const places = [
      place,
      { ...place, channel: "direct" },
      { ...place, leadId: "l_2" },
      { ...place, organizationId: "o_2" },
      { ...place, userId: "u_2" },
    ];

    expect(new Set(places.map(answerDraftKey))).toHaveLength(places.length);
  });
});

describe("organizationPlanActivationPendingKey", () => {
  it("gives each organization its own key", () => {
    expect(organizationPlanActivationPendingKey("t_1")).toBe(
      organizationPlanActivationPendingKey("t_1"),
    );
    expect(organizationPlanActivationPendingKey("t_1")).not.toBe(
      organizationPlanActivationPendingKey("t_2"),
    );
  });
});
