import {
  type LeadWithContext,
  type PeoplePlace,
  repositories,
  type SequencePlaceOfLead,
} from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { LeadInSequenceDto, LeadSignalDto, PeopleGroupDto } from "@huglead/shared/dtos";
import type { LeadSequenceBody, SequencePeopleQuery } from "@huglead/shared/validators";
import { SequencePeopleGroupSchema } from "@huglead/storage-values";
import { HTTPException } from "hono/http-exception";
import { shownCompaniesOf, topGradeOf } from "../engine/lead-facts.js";
import { findOwnCampaign } from "./campaign.service.js";
import { turnOf } from "./lead-turn.js";
import { toLeadSignal, toSequencePerson } from "./lead.service.js";
import { requestedLead } from "./requested-lead.js";
import { historyOf } from "./sequence-history.js";

const PEOPLE_PER_PAGE = 60;
const UNDO_TIME_MS = time.ONE_MINUTE;

interface CampaignOfOrganization {
  campaignId: string;
  organizationId: string;
}

interface OwnLead {
  leadId: string;
  organizationId: string;
}

type PeopleListInput = CampaignOfOrganization & SequencePeopleQuery;

function placeOf({ end, step }: SequencePeopleQuery): PeoplePlace {
  if (step !== undefined) {
    return { step };
  }

  return end === undefined ? "everybody" : { end };
}

function notFound(): HTTPException {
  return new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
}

async function signalOf(lead: LeadWithContext): Promise<LeadSignalDto | null> {
  const { topSignal } = lead;
  const grades = topSignal === null ? [] : await repositories.signalGrade.listShownByLeads([lead]);

  return topSignal === null ? null : toLeadSignal(topSignal, topGradeOf(lead, grades));
}

export class SequencePeopleService {
  public async list(input: PeopleListInput): Promise<PeopleGroupDto[]> {
    const { campaignId, group = null, organizationId, page } = input;
    await findOwnCampaign(organizationId, campaignId);
    const rows = await repositories.sequencePeople.listPage({
      campaignId,
      group,
      limit: PEOPLE_PER_PAGE,
      place: placeOf(input),
      skip: (page - 1) * PEOPLE_PER_PAGE,
    });
    const leads = await repositories.lead.listByIds(
      rows.map(({ leadId }) => leadId),
      organizationId,
    );
    const companies = await shownCompaniesOf(leads);
    const people = new Map(
      leads.map((lead) => [lead.id, toSequencePerson(lead, companies.get(lead.id))]),
    );
    const groups = Map.groupBy(rows, (row) => row.group);

    return SequencePeopleGroupSchema.options.flatMap((name) => {
      const members = groups.get(name) ?? [];
      const [first] = members;

      return first === undefined
        ? []
        : [
            {
              group: name,
              count: first.count,
              people: members.flatMap(({ at, leadId }) => {
                const person = people.get(leadId);
                return person === undefined
                  ? []
                  : [{ ...person, at: at === null ? null : at.toISOString() }];
              }),
            },
          ];
    });
  }

  public async find({
    campaignId,
    leadId,
    organizationId,
  }: CampaignOfOrganization & OwnLead): Promise<LeadInSequenceDto> {
    const place = await repositories.sequenceLead.findByLead({ leadId, organizationId });

    if (place?.campaignId !== campaignId) {
      throw notFound();
    }

    return this.describe(place, organizationId);
  }

  /** A press takes the lead out at once, and a minute long it can be taken back. */
  public async setStopped({
    isStopped,
    leadId,
    organizationId,
  }: LeadSequenceBody & OwnLead): Promise<LeadInSequenceDto> {
    const { sequenceLead } = repositories;
    const now = new Date();
    const before = await sequenceLead.findByLead({ leadId, organizationId });

    if (before === null) {
      throw notFound();
    }

    if (isStopped) {
      const canUndoUntil = new Date(now.getTime() + UNDO_TIME_MS);
      await sequenceLead.stopByPress(leadId, { canUndoUntil, stoppedAt: now });
    } else if (before.stepId === null && !(await sequenceLead.undoPress(leadId, now))) {
      throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
    }

    return this.find({ campaignId: before.campaignId, leadId, organizationId });
  }

  private async describe(
    place: SequencePlaceOfLead,
    organizationId: string,
  ): Promise<LeadInSequenceDto> {
    const { endLine, enteredAt, leadId, outcome, stepId, stoppedStepId } = place;
    const lead = await requestedLead(organizationId, leadId);
    const [companies, signal, steps, messages] = await Promise.all([
      shownCompaniesOf([lead]),
      signalOf(lead),
      repositories.leadStep.listByLead(leadId),
      repositories.leadMessage.listByLead({ leadId, organizationId }),
    ]);
    const current = steps.find((step) => step.stepId === stepId);

    return {
      lead: toSequencePerson(lead, companies.get(leadId)),
      signal,
      enteredAt: enteredAt.toISOString(),
      way: steps.map((step) => step.stepId),
      stepId: stepId ?? stoppedStepId,
      endLine,
      outcome,
      events: historyOf({ messages, place, steps }),
      turn: current === undefined ? null : turnOf(current),
    };
  }
}
