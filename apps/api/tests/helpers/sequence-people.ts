import { prisma } from "@huglead/db";
import { httpStatus } from "@huglead/shared/constants";
import {
  type LeadInSequenceDto,
  LeadInSequenceResponseSchema,
  type PeopleGroupDto,
  PeopleGroupsResponseSchema,
  type SequencePeopleDto,
  SequenceResponseSchema,
} from "@huglead/shared/dtos";
import { linesOf, walkSequence } from "@huglead/shared/sequence";
import { expect } from "vitest";
import { sequencePeopleService, sequenceService } from "../../src/services/index.js";
import type { LinkedinLead } from "./lead-linkedin.js";
import type { SequenceWorld } from "./sequence-world.js";
import type { SessionTestUser } from "./session-client.js";

type Web = (
  user: SessionTestUser,
  method: string,
  path: string,
  body?: unknown,
) => Promise<Response>;

/** What a member of the organization sees of the people in its sequence. */
export class PeopleViewer {
  private readonly user: SessionTestUser;

  private readonly web: Web;

  private readonly world: SequenceWorld;

  public constructor(web: Web, world: SequenceWorld, user = world.organization.member) {
    this.user = user;
    this.web = web;
    this.world = world;
  }

  public async request(path: string, method = "GET", body?: unknown): Promise<Response> {
    const { organizationId } = this.world.campaign;
    return this.web(this.user, method, `/organizations/${organizationId}${path}`, body);
  }

  public async requestPeople(query: string): Promise<Response> {
    return this.request(`/campaigns/${this.world.campaign.campaignId}/sequence/people?${query}`);
  }

  public async requestLead(leadId: string): Promise<Response> {
    const { campaignId } = this.world.campaign;
    return this.request(`/campaigns/${campaignId}/sequence/leads/${leadId}`);
  }

  public async press({ lead }: Pick<LinkedinLead, "lead">, isStopped: boolean): Promise<Response> {
    return this.request(`/leads/${lead.id}/sequence`, "PUT", { isStopped });
  }

  public async counts(): Promise<SequencePeopleDto> {
    const response = await this.request(`/campaigns/${this.world.campaign.campaignId}/sequence`);
    const { data } = SequenceResponseSchema.parse(await response.json());

    if (data === null) {
      throw new Error("There is no sequence");
    }

    return data.people;
  }

  public async groups(query: string): Promise<PeopleGroupDto[]> {
    const response = await this.requestPeople(query);
    expect(response.status).toBe(httpStatus.OK);

    return PeopleGroupsResponseSchema.parse(await response.json()).data.groups;
  }

  /** The ids of the people in each group of a place. */
  public async ids(query: string): Promise<Partial<Record<PeopleGroupDto["group"], string[]>>> {
    const groups = await this.groups(query);
    return Object.fromEntries(
      groups.map(({ group, people }) => [group, people.map(({ id }) => id)]),
    );
  }

  public async lead({ lead }: Pick<LinkedinLead, "lead">): Promise<LeadInSequenceDto> {
    const response = await this.requestLead(lead.id);
    expect(response.status).toBe(httpStatus.OK);

    return LeadInSequenceResponseSchema.parse(await response.json()).data;
  }
}

/** The events of a lead's history in short: what it was, and of which step. */
export function eventsIn({ events }: LeadInSequenceDto): string[] {
  return events.map((event) => ("type" in event ? `${event.kind} ${event.type}` : event.kind));
}

/**
 * Invariant: every lead that came in is on exactly one step, at one end or stopped, and these add
 * up to all leads. Every list has as many people as the canvas says.
 */
export async function expectEverybodyCountedOnce({ campaign }: SequenceWorld): Promise<void> {
  const { campaignId, organizationId } = campaign;
  const sequence = await sequenceService.read(organizationId, campaignId);
  const cameIn = await prisma.sequenceLead.findMany({ where: { campaignId } });

  if (sequence === null) {
    throw new Error("There is no sequence");
  }

  const { people, steps } = sequence;
  const sumOf = (counts: Record<string, number>) =>
    Object.values(counts).reduce((sum, count) => sum + count, 0);
  const list = async (place: { end?: string; step?: string }) =>
    sequencePeopleService.list({ campaignId, organizationId, page: 1, ...place });
  const seen: string[] = [];

  for (const { step } of walkSequence(steps)) {
    const groups = await list({ step: step.id });
    const idsOf = (...names: PeopleGroupDto["group"][]) =>
      groups
        .filter(({ group }) => names.includes(group))
        .flatMap((group) => group.people.map(({ id }) => id));
    expect(idsOf("next", "waiting")).toHaveLength(people.steps[step.id] ?? 0);
    seen.push(...idsOf("next", "waiting", "stopped"));
  }

  for (const line of linesOf(steps)) {
    const ids = (await list({ end: line })).flatMap((group) => group.people.map(({ id }) => id));
    expect(ids).toHaveLength(people.ends[line] ?? 0);
    seen.push(...ids);
  }

  expect(people.all).toBe(cameIn.length);
  expect(sumOf(people.steps) + sumOf(people.ends) + people.stopped).toBe(cameIn.length);
  expect(seen.toSorted()).toEqual(cameIn.map(({ leadId }) => leadId).toSorted());
}
