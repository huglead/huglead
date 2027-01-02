import {
  LeadMessageDirection,
  LeadMessageKind,
  LeadStepState,
  MessageChannel,
  SequenceOutcome,
} from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import { IdRowSchema, parseRawRows } from "./row-page.js";

export interface PersonInSequences {
  emails: readonly string[];
  links: readonly string[];
  memberIds: readonly string[];
}

export interface SequenceRemovalRepositoryParams {
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

function isAmong(listed: readonly string[], ...values: readonly Prisma.Sql[]): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM json_each(${JSON.stringify(listed)}) x WHERE x."value" IN (${Prisma.join(values)})
  )`;
}

function isListed(leadId: Prisma.Sql, leadIds: readonly string[]): Prisma.Sql {
  return Prisma.sql`${leadId} IN (SELECT "value" FROM json_each(${JSON.stringify(leadIds)}))`;
}

function emailIn(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`lower(trim(${column}, ' <>'))`;
}

function hasReached({ emails, links, memberIds }: PersonInSequences): Prisma.Sql {
  return Prisma.sql`(
    ${isAmong(links, Prisma.sql`t."personAddress"`, Prisma.sql`t."knownProfileAddress"`)}
    OR ${isAmong(memberIds, Prisma.sql`t."personId"`)}
    OR ${isAmong(emails, Prisma.sql`t."emailAddress"`, Prisma.sql`t."knownEmailAddress"`)}
  )`;
}

function isWrittenTo({ emails, links }: PersonInSequences): Prisma.Sql {
  const target = Prisma.sql`t."words" ->> 'target'`;
  return Prisma.sql`(${isAmong(links, target)} OR ${isAmong(emails, emailIn(target))})`;
}

function isTheirMessage({ emails, links, memberIds }: PersonInSequences): Prisma.Sql {
  const address = Prisma.sql`
    iif(m."direction" = ${LeadMessageDirection.incoming}, m."sentFrom", m."sendTo")
  `;
  return Prisma.sql`(
    ${isAmong(links, address)} OR ${isAmong(memberIds, Prisma.sql`m."personId"`)}
    OR ${isAmong(emails, emailIn(address))}
  )`;
}

export function isTheirLead({
  emails,
  links,
}: Pick<PersonInSequences, "emails" | "links">): Prisma.Sql {
  const addresses = [
    Prisma.sql`l."personKey"`,
    Prisma.sql`l."editedLinkedinUrl"`,
    Prisma.sql`l."editedXUrl"`,
    Prisma.sql`p."profileUrl"`,
    Prisma.sql`p."linkedinUrl"`,
    Prisma.sql`p."xUrl"`,
    Prisma.sql`c."profileUrl"`,
    Prisma.sql`c."linkedinUrl"`,
    Prisma.sql`c."xUrl"`,
  ];
  const mailboxes = [Prisma.sql`l."editedEmail"`, Prisma.sql`p."email"`, Prisma.sql`c."email"`].map(
    emailIn,
  );

  return Prisma.sql`(${isAmong(links, ...addresses)} OR ${isAmong(emails, ...mailboxes)})`;
}

export class SequenceRemovalRepository {
  public constructor(private readonly prisma: SequenceRemovalRepositoryParams) {}

  public async listLeads(person: PersonInSequences): Promise<string[]> {
    const rows = await this.prisma.$queryRaw(Prisma.sql`
      SELECT q."leadId" AS "id" FROM "sequence_lead" q
      JOIN "lead" l ON l."id" = q."leadId"
      LEFT JOIN "person" p ON p."id" = l."personId"
      LEFT JOIN "person" c ON c."id" = l."contactPersonId"
      WHERE ${isTheirLead(person)}
        OR EXISTS (
          SELECT 1 FROM "lead_step" t
          WHERE t."leadId" = q."leadId" AND (${hasReached(person)} OR ${isWrittenTo(person)})
        )
        OR EXISTS (
          SELECT 1 FROM "lead_message" m WHERE m."leadId" = q."leadId" AND ${isTheirMessage(person)}
        )
    `);

    return parseRawRows("listLeads", IdRowSchema, rows).map(({ id }) => id);
  }

  public async stop(leadIds: readonly string[], stoppedAt: Date): Promise<void> {
    await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = NULL,
        "stoppedStepId" = coalesce("stepId", "stoppedStepId"),
        "endLine" = NULL,
        "outcome" = ${SequenceOutcome.stopped},
        "endedAt" = iif("stepId" IS NULL, "endedAt", ${stoppedAt}),
        "canUndoUntil" = NULL
      WHERE ${isListed(Prisma.sql`"leadId"`, leadIds)}
    `);
  }

  public async forgetSentTexts(
    person: PersonInSequences,
    leadIds: readonly string[],
  ): Promise<void> {
    await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "lead" AS l SET "sentChannel" = NULL, "sentText" = NULL, "updatedAt" = ${new Date()}
      WHERE ${isListed(Prisma.sql`l."id"`, leadIds)} AND EXISTS (
        SELECT 1 FROM "lead_message" m LEFT JOIN "lead_step" t ON t."id" = m."leadStepId"
        WHERE m."leadId" = l."id" AND m."kind" = ${LeadMessageKind.step}
          AND m."channel" = l."sentChannel" AND m."text" = l."sentText"
          AND (${isTheirMessage(person)} OR ${hasReached(person)})
      )
    `);
  }

  public async deleteComments(
    person: PersonInSequences,
    leadIds: readonly string[],
  ): Promise<void> {
    await this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM "lead_message"
      WHERE ${isListed(Prisma.sql`"leadId"`, leadIds)}
        AND "kind" = ${LeadMessageKind.step} AND "channel" = ${MessageChannel.reply}
        AND "leadStepId" IN (SELECT t."id" FROM "lead_step" t WHERE ${hasReached(person)})
    `);
  }

  public async forgetSteps(person: PersonInSequences, leadIds: readonly string[]): Promise<void> {
    const ofLeads = isListed(Prisma.sql`t."leadId"`, leadIds);

    await this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM "lead_step" AS t WHERE ${ofLeads} AND t."state" = ${LeadStepState.waiting}
    `);
    await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "lead_step" AS t SET "words" = NULL WHERE ${ofLeads} AND t."words" IS NOT NULL
    `);
    await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "lead_step" AS t SET
        "emailAddress" = NULL,
        "personAddress" = NULL,
        "knownEmailAddress" = NULL,
        "knownProfileAddress" = NULL,
        "personId" = NULL,
        "postId" = NULL,
        "answer" = NULL,
        "answerBy" = NULL,
        "answerDays" = NULL,
        "answeredAt" = NULL
      WHERE ${ofLeads} AND ${hasReached(person)}
    `);
  }
}
