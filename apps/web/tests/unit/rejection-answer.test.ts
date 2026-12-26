// @vitest-environment happy-dom
import type { PreviewLeadDto } from "@huglead/shared/dtos";
import { createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PreviewLeadRow } from "../../src/components/leads/PreviewLeadRow";
import { afterTimers, buttonNamed, click, mount, typeInto, unmountAll } from "../support/dom";
import { previewLeadFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const REJECT = "PUT rejection";
const REJECTED = previewLeadFixture({ status: "rejected" });

interface LeadProbeProps {
  lead: PreviewLeadDto;
}

function LeadProbe({ lead: first }: Readonly<LeadProbeProps>) {
  const [lead, setLead] = useState(first);

  return createElement(PreviewLeadRow, {
    lead,
    onChanged: (changed) => setLead((current) => ({ ...current, ...changed })),
    organizationId: ORGANIZATION_ID,
  });
}

function open(lead: PreviewLeadDto, answer: () => Promise<PreviewLeadDto | undefined>) {
  const api = createProductApi(null, { [REJECT]: answer });
  mount(createElement(api.Provider, null, createElement(LeadProbe, { lead })));

  return { bodies: () => api.calls.map(({ body }) => body) };
}

function field(): HTMLTextAreaElement {
  const found = document.querySelector("textarea");

  if (found === null) {
    throw new Error("No text field");
  }

  return found;
}

afterEach(unmountAll);

describe("rejecting a lead", () => {
  it("keeps the button's name while it only shows a loader", async () => {
    open(previewLeadFixture(), () => Promise.withResolvers<undefined>().promise);

    click(buttonNamed("Reject Robin Orbit"));
    await afterTimers();

    const busy = document.querySelector('button[aria-busy="true"]');
    expect(busy?.lastElementChild?.textContent).toBe("Reject Robin Orbit");
  });

  it("saves another reason in the founder's words, and shows it when it is opened again", async () => {
    const api = open(REJECTED, () =>
      Promise.resolve({ ...REJECTED, rejectionReason: "A student" }),
    );
    const other = buttonNamed("Other");
    expect(other.getAttribute("aria-pressed")).toBe("false");

    click(other);
    click(buttonNamed("Save"));
    expect(document.body.textContent).toContain("Write a reason.");

    typeInto(field(), "A student");
    click(buttonNamed("Save"));
    await afterTimers();
    await afterTimers();

    expect(api.bodies()).toEqual([{ note: "A student", reason: "other" }]);
    expect(other.getAttribute("aria-pressed")).toBe("true");

    click(other);
    expect(field().value).toBe("A student");
  });

  it("keeps the dialog open with the text when saving fails", async () => {
    open(REJECTED, () => Promise.resolve(undefined));

    click(buttonNamed("Other"));
    typeInto(field(), "A student");
    click(buttonNamed("Save"));
    await afterTimers();
    await afterTimers();

    expect(field().value).toBe("A student");
    expect(document.body.textContent).toContain("The reason wasn't saved. Try again.");
  });
});
