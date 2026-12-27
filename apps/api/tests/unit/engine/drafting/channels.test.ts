import type { LeadWithContext, Person, Signal } from "@huglead/db";
import { describe, expect, it } from "vitest";
import { leadChannels } from "../../../../src/engine/drafting/channels.js";
import { newSignal } from "../../../helpers/engine-source.js";
import { newPerson, NO_CONTACT } from "../../../helpers/people.js";

const REDDIT_PROFILE = "https://reddit.com/user/robin";
const LINKEDIN_PROFILE = "https://linkedin.com/in/robin-orbit";
const CREATED_AT = new Date("2026-12-24T00:00:00.000Z");

function signal(data: Partial<Signal> = {}): Signal {
  return {
    ...newSignal("1"),
    authorMemberUrl: null,
    authorAvatarUrl: null,
    id: "signal-1",
    source: "reddit",
    url: "https://post.example/1",
    createdAt: CREATED_AT,
    ...data,
  };
}

function person(data: Partial<Person> = {}): Person {
  return newPerson({ profileUrl: REDDIT_PROFILE, ...data });
}

function lead(data: Partial<LeadWithContext>): Parameters<typeof leadChannels>[0] {
  return {
    ...NO_CONTACT,
    person: null,
    personKey: REDDIT_PROFILE,
    topSignal: signal(),
    ...data,
  };
}

const reply = { channel: "reply", maxLength: 1000, sendTo: "https://post.example/1" };
const direct = { channel: "direct", maxLength: 1000, sendTo: REDDIT_PROFILE };
const email = { channel: "email", maxLength: 2000, sendTo: "robin@orbit.example" };
const nowhere = { channel: "direct", maxLength: 200, sendTo: null };

describe("leadChannels", () => {
  it.each([
    ["a Reddit author", {}, [reply, direct]],
    [
      "a person with an email",
      { person: person({ email: "robin@orbit.example" }) },
      [reply, direct, email],
    ],
    ["someone on a competitor's post", { topSignal: signal({ kind: "engaging" }) }, [direct]],
    [
      "someone who commented on the founder's post",
      { topSignal: signal({ externalId: "comment:1:own:p", kind: "engaging_own" }) },
      [reply, direct],
    ],
    [
      "someone who reacted to the founder's post",
      { topSignal: signal({ externalId: "reaction:1:2:own:p", kind: "engaging_own" }) },
      [direct],
    ],
    [
      "an X author",
      { personKey: "https://x.com/robin", topSignal: signal({ source: "x" }) },
      [
        { ...reply, maxLength: 280 },
        { ...direct, sendTo: "https://x.com/robin" },
      ],
    ],
    [
      "a LinkedIn author",
      { personKey: LINKEDIN_PROFILE, topSignal: signal({ source: "linkedin" }) },
      [reply, { ...direct, maxLength: 200, sendTo: LINKEDIN_PROFILE }],
    ],
    [
      "someone who took a new role",
      {
        personKey: LINKEDIN_PROFILE,
        topSignal: signal({ source: "linkedin", kind: "job_change" }),
      },
      [{ ...direct, maxLength: 200, sendTo: LINKEDIN_PROFILE }],
    ],
    [
      "a person at a company with an open job",
      {
        person: person({ profileUrl: LINKEDIN_PROFILE }),
        personKey: "company:orbit.example",
        topSignal: signal({ source: "linkedin", kind: "hiring" }),
      },
      [{ ...direct, maxLength: 200, sendTo: LINKEDIN_PROFILE }],
    ],
    [
      "a person looked up on another site than their post",
      { person: person({ profileUrl: LINKEDIN_PROFILE }) },
      [reply, { ...direct, maxLength: 200, sendTo: LINKEDIN_PROFILE }],
    ],
    [
      "a LinkedIn author whose profile was corrected",
      {
        editedLinkedinUrl: "https://linkedin.com/in/kim-comet",
        person: person({ profileUrl: LINKEDIN_PROFILE }),
        personKey: LINKEDIN_PROFILE,
      },
      [reply, { ...direct, maxLength: 200, sendTo: "https://linkedin.com/in/kim-comet" }],
    ],
    [
      "an X author whose profile was corrected",
      { editedXUrl: "https://x.com/kim_comet", personKey: "https://x.com/robin" },
      [reply, { ...direct, sendTo: "https://x.com/kim_comet" }],
    ],
    [
      "a Reddit author with an added LinkedIn profile",
      { editedLinkedinUrl: LINKEDIN_PROFILE },
      [reply, direct],
    ],
    ["an author known by handle only", { personKey: "reddit:robin" }, [reply]],
    [
      "a company in the news",
      { personKey: "company:orbit.example", topSignal: signal({ source: "web" }) },
      [nowhere],
    ],
    [
      "a profile nobody can be messaged on",
      { personKey: "https://linkedin.com/company/orbit", topSignal: null },
      [nowhere],
    ],
  ])("reaches %s", (_case, data, channels) => {
    expect(leadChannels(lead(data))).toEqual(channels);
  });
});
