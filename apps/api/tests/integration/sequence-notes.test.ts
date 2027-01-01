import { prisma } from "@huglead/db";
import { httpStatus, limits, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnipileFailure } from "../helpers/fake-unipile-part.js";
import type { LinkedinLead } from "../helpers/lead-linkedin.js";
import { addStep, stepsRightAway } from "../helpers/sequence-steps.js";
import { openTextWorld, runSteps, type TextWorld } from "../helpers/sequence-texts.js";
import {
  acceptInvitation,
  actsOn,
  bringLead,
  closeSequenceWorld,
  stepOf,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

let world: TextWorld;

/** One invitation with a note, and a visit for whoever accepts it. */
function noteSteps(own?: string): { id: string; steps: SequenceStep[] } {
  const { id, steps } = addStep([], "connect");
  const withNote = updateStep(steps, id, {
    note: true,
    ...(own !== undefined && { mode: "own", text: own }),
  });

  return { id, steps: addStep(withNote, "visit").steps };
}

function notes(): Array<string | null> {
  return world.unipile.linkedin.requests.map(({ note }) => note);
}

async function bringLeads(count: number): Promise<void> {
  for (let brought = 0; brought < count; brought += 1) {
    await bringLead(world);
  }
}

async function requestTo({ lead }: LinkedinLead) {
  return prisma.leadMessage.findFirstOrThrow({
    where: { kind: "request", leadId: lead.id },
    select: { failure: true, state: true, text: true },
  });
}

beforeEach(async () => {
  world = await openTextWorld();
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the note on an invitation (integration)", () => {
  it("goes with three invitations in 30 days, and the others go without", async () => {
    await bringLeads(6);
    await runSteps(world, noteSteps("Hi {first_name}!").steps, 2 * time.ONE_HOUR);

    expect(notes()).toEqual([
      ...Array.from({ length: limits.MAX_INVITATION_NOTES_PER_MONTH }, () => "Hi Odalys!"),
      null,
      null,
      null,
    ]);

    await world.clock.pass(29 * time.ONE_DAY, 6 * time.ONE_HOUR);
    await bringLead(world);
    await world.clock.pass(time.ONE_HOUR);
    expect(notes()).toHaveLength(7);
    expect(notes().at(-1)).toBeNull();

    await world.clock.pass(time.ONE_DAY, 6 * time.ONE_HOUR);
    await bringLead(world);
    await world.clock.pass(time.ONE_HOUR);
    expect(notes()).toHaveLength(8);
    expect(notes().at(-1)).toBe("Hi Odalys!");
  });

  it("is written by Huglead and kept with the invitation", async () => {
    const to = await bringLead(world);
    await runSteps(world, noteSteps().steps);

    expect(world.writer.calls).toMatchObject([{ text: { role: null, type: "note" } }]);
    expect(notes()).toEqual(["Text 1 about invoices."]);
    await expect(requestTo(to)).resolves.toMatchObject({
      state: "sent",
      text: "Text 1 about invoices.",
    });
  });

  it.each<UnipileFailure>([
    {
      detail: "You have reached the limit for custom messages.",
      status: httpStatus.FORBIDDEN,
      type: "provider/usage_limit_reached",
    },
    {
      detail: "You have reached the maximum number of characters for the custom message.",
      status: httpStatus.BAD_REQUEST,
      type: "provider/invalid_parameters",
    },
  ])("is left out once LinkedIn refuses it: $detail", async (failure) => {
    const { id, steps } = noteSteps();
    const to = await bringLead(world);
    world.unipile.linkedin.refuseNext(failure);
    await runSteps(world, steps);

    expect(notes()).toEqual([null]);
    await expect(stepOf(to, id)).resolves.toMatchObject({
      isNoteRefused: true,
      state: "done",
      tries: 0,
    });
    await expect(requestTo(to)).resolves.toEqual({ failure: null, state: "sent", text: "" });

    await acceptInvitation(world, to);
    await world.clock.pass(time.TEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["connect", "visit"]);

    await bringLeads(limits.MAX_INVITATION_NOTES_PER_MONTH);
    await world.clock.pass(time.ONE_HOUR);
    expect(notes().slice(1)).toEqual([expect.any(String), expect.any(String), expect.any(String)]);
  });

  it("is left out when nobody could write it for a day, and costs no place", async () => {
    const to = await bringLead(world);
    const { id, steps } = noteSteps();
    const { otherwise } = world.writer;
    world.writer.otherwise = () => new Response(null, { status: httpStatus.BAD_GATEWAY });
    await runSteps(world, steps, 20 * time.ONE_HOUR, time.THIRTY_MINUTES);
    expect(notes()).toEqual([]);
    await expect(stepOf(to, id)).resolves.toMatchObject({ state: "waiting", tries: 0 });

    await world.clock.pass(6 * time.ONE_HOUR, time.THIRTY_MINUTES);
    expect(notes()).toEqual([null]);

    world.writer.otherwise = otherwise;
    await bringLeads(limits.MAX_INVITATION_NOTES_PER_MONTH);
    await world.clock.pass(2 * time.ONE_HOUR);
    expect(notes().slice(1)).toEqual([expect.any(String), expect.any(String), expect.any(String)]);
  });

  it("costs no place when nothing was sent with it", async () => {
    const known = await bringLead(world, { distance: "FIRST_DEGREE" });
    const asked = await bringLead(world, { request: "sent" });
    const gone = await bringLead(world);
    world.unipile.linkedin.leave(gone.person);
    await runSteps(world, noteSteps("Hi {first_name}!").steps, time.ONE_HOUR);

    expect(notes()).toEqual([]);
    await expect(requestTo(asked)).resolves.toMatchObject({ state: "sent", text: "" });
    expect(actsOn(world, known.person)).toEqual(["visit"]);

    await bringLeads(limits.MAX_INVITATION_NOTES_PER_MONTH);
    await world.clock.pass(2 * time.ONE_HOUR);
    expect(notes()).toEqual(["Hi Odalys!", "Hi Odalys!", "Hi Odalys!"]);
  });

  it("isn't asked for when the lead is known to be connected", async () => {
    const to = await bringLead(world, { distance: "FIRST_DEGREE" });
    const { id, steps } = addStep(stepsRightAway("visit"), "connect");
    await runSteps(world, updateStep(steps, id, { note: true }));

    await expect(stepOf(to, id)).resolves.toMatchObject({ state: "known" });
    expect(world.writer.calls).toEqual([]);
  });
}, 120_000);
