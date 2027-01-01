import { LeadMessageState } from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { chunkBoundParameters } from "../d1-columns.js";
import { type ApproachedLeadDelegate, approachedConnection } from "./approached.js";
import { NEVER_SENT } from "./never-sent.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";

export interface PersonAddresses {
  emails: readonly string[];
  links: readonly string[];
  memberIds: readonly string[];
}

const TextListSchema = z
  .string()
  .transform((list): unknown => JSON.parse(list))
  .pipe(z.array(z.union([z.string().nullable(), z.array(z.string())])))
  .transform((list) => list.flat().filter((text) => text !== null));

const PersonRowSchema = IdRowSchema.extend({
  addresses: TextListSchema,
  kind: z.enum(["connection", "mention", "message", "other", "text", "typed_email"]),
  leadId: z.string().nullable(),
  typed: TextListSchema,
});

export type PersonRow = z.infer<typeof PersonRowSchema>;

export interface PersonRemovalRepositoryParams {
  lead: ApproachedLeadDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

const { bounced, failed, not_found: notFound, unchecked } = LeadMessageState;

const presses = Prisma.sql`m."lostPresses"`;

const mentions = Prisma.sql`json_tree(json_array(
  json(m."lostPresses"), json(m."bounces"),
  iif(m."direction" = 'incoming', json_object('sendTo', m."sendTo"), NULL)
))`;

const messageAddresses = Prisma.sql`json((
  SELECT json_group_array(e."value")
  FROM json_tree(json_object(
    'sendTo', iif(m."channel" = 'reply', NULL, m."sendTo"), 'personId', m."personId",
    'sentFrom', iif(m."direction" = 'incoming', m."sentFrom", NULL),
    'lostPresses', json(m."lostPresses"), 'bounces', json(m."bounces")
  )) e
  WHERE e."type" = 'text' AND e."key" IN ('sendTo', 'personId', 'sentFrom')
))`;

const leads = Prisma.sql`
  "lead" l
  LEFT JOIN "person" p ON p."id" = l."personId"
  LEFT JOIN "person" c ON c."id" = l."contactPersonId"
`;

const leadAddresses = Prisma.sql`
  l."personKey", l."editedLinkedinUrl", l."editedXUrl", l."editedEmail", l."siteEmail",
  p."profileUrl", p."linkedinUrl", p."xUrl", p."email",
  c."profileUrl", c."linkedinUrl", c."xUrl", c."email"
`;

const isSentText = Prisma.sql`(l."sentChannel" IS m."channel" AND l."sentText" IS m."text")`;

const holdsText = Prisma.sql`(
  m."direction" = 'outgoing' AND m."kind" = 'first'
  AND (${isSentText} OR l."messages" -> m."channel" ->> 'text' IS m."text")
)`;

const newUuid = Prisma.sql`lower(
  hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
  || '-a' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))
)`;

function isIn(value: Prisma.Sql, listed: readonly string[]): Prisma.Sql {
  const values = Prisma.sql`SELECT "value" FROM json_each(${JSON.stringify(listed)})`;
  return Prisma.sql`coalesce(${value} IN (${values}), FALSE)`;
}

function isTheirEmail({ emails }: PersonAddresses, address: Prisma.Sql): Prisma.Sql {
  return isIn(Prisma.sql`lower(trim(${address}, ' <>'))`, emails);
}

function isTypedEmail(person: PersonAddresses): Prisma.Sql {
  const [typed, onSite] = [Prisma.sql`l."editedEmail"`, Prisma.sql`l."siteEmail"`];
  return Prisma.sql`(${isTheirEmail(person, typed)} OR ${isTheirEmail(person, onSite)})`;
}

function isTheirs(person: PersonAddresses, address: Prisma.Sql, memberId: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    CASE m."channel"
      WHEN 'direct' THEN ${isIn(address, person.links)} OR ${isIn(memberId, person.memberIds)}
      WHEN 'email' THEN ${isTheirEmail(person, address)}
      ELSE FALSE
    END
  `;
}

function isTheirMessage(person: PersonAddresses): Prisma.Sql {
  // Our own messages have the customer's mailbox in `sentFrom`.
  const address = Prisma.sql`iif(m."direction" = 'incoming', m."sentFrom", m."sendTo")`;
  return isTheirs(person, address, Prisma.sql`m."personId"`);
}

function isTheirMention(person: PersonAddresses): Prisma.Sql {
  const field = (name: string) => Prisma.sql`iif(e."type" = 'object', e."value" ->> ${name}, NULL)`;
  return isTheirs(person, field("sendTo"), field("personId"));
}

function hasTheirMention(person: PersonAddresses): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM ${mentions} e WHERE ${isTheirMention(person)})`;
}

function withoutTheirs(person: PersonAddresses, list: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    SELECT json_group_array(json(${list} -> e."fullkey")) FROM json_each(${list}) e
    WHERE NOT ${isTheirMention(person)}
  )`;
}

function isTheirConnection({ links, memberIds }: PersonAddresses): Prisma.Sql {
  const [address, memberId] = [Prisma.sql`o."address"`, Prisma.sql`o."personId"`];
  return Prisma.sql`(${isIn(address, links)} OR ${isIn(memberId, memberIds)})`;
}

function isOneOf(ids: readonly string[]): Prisma.Sql {
  return isIn(Prisma.sql`m."id"`, ids);
}

export class PersonRemovalRepository {
  public constructor(private readonly prisma: PersonRemovalRepositoryParams) {}

  public async list(
    person: PersonAddresses,
    leadIds: readonly string[] = [],
  ): Promise<PersonRow[]> {
    const isListed = isIn(Prisma.sql`l."id"`, leadIds);
    const rows = await this.prisma.$queryRaw(Prisma.sql`
      SELECT
        CASE
          WHEN ${isTheirMessage(person)} THEN 'message'
          WHEN ${hasTheirMention(person)} THEN 'mention'
          ELSE 'other'
        END AS "kind",
        m."id", m."leadId", json_array(${messageAddresses}, ${leadAddresses}) AS "addresses",
        '[]' AS "typed"
      FROM ${leads} JOIN "lead_message" m ON m."leadId" = l."id"
      WHERE ${isListed} OR ${isTheirMessage(person)} OR ${hasTheirMention(person)}
      UNION ALL
      SELECT iif(${isTheirConnection(person)}, 'connection', 'other'), o."id", o."leadId",
        json_array(o."address", o."personId", ${leadAddresses}), '[]'
      FROM ${leads} JOIN "lead_connection" o ON o."leadId" = l."id"
      WHERE ${isListed} OR ${isTheirConnection(person)}
      UNION ALL
      SELECT 'text', m."id", m."leadId", '[]', '[]'
      FROM "lead" l JOIN "lead_message" m ON m."leadId" = l."id"
      WHERE ${isTheirMessage(person)} AND ${holdsText}
      UNION ALL
      SELECT iif(${isTypedEmail(person)}, 'typed_email', 'other'), l."id", l."id",
        json_array(${leadAddresses}),
        json_array(l."editedName", l."editedPosition", l."editedCompany", l."editedLocation")
      FROM ${leads}
      WHERE ${isListed} OR ${isTypedEmail(person)} OR ${isTheirEmail(person, Prisma.sql`p."email"`)}
        OR ${isTheirEmail(person, Prisma.sql`c."email"`)}
      UNION ALL
      SELECT 'other', p."id", NULL,
        json_array(p."profileUrl", p."linkedinUrl", p."xUrl", p."email"), '[]'
      FROM "person" p WHERE ${isTheirEmail(person, Prisma.sql`p."email"`)}
    `);

    return parseRawRows("list", PersonRowSchema, rows);
  }

  public async keepApproaches(ids: readonly string[]): Promise<void> {
    for (const chunk of chunkBoundParameters(ids, 2)) {
      const deleted = { id: { in: chunk } };
      await this.prisma.lead.updateMany({
        where: {
          approachedAt: null,
          OR: [
            { connections: { some: { AND: [deleted, approachedConnection] } } },
            { conversation: { some: { ...deleted, state: { notIn: NEVER_SENT } } } },
          ],
        },
        data: { approachedAt: new Date() },
      });
    }
  }

  public async forgetTypedEmails(
    person: PersonAddresses,
    leadIds: readonly string[],
  ): Promise<number> {
    const [typed, onSite] = [Prisma.sql`l."editedEmail"`, Prisma.sql`l."siteEmail"`];

    return this.prisma.$executeRaw(Prisma.sql`
      UPDATE "lead" AS l
      SET "editedEmail" = iif(${isTheirEmail(person, typed)}, NULL, ${typed}),
        "siteEmail" = iif(${isTheirEmail(person, onSite)}, NULL, ${onSite}),
        "updatedAt" = ${new Date()}
      WHERE ${isIn(Prisma.sql`l."id"`, leadIds)} AND ${isTypedEmail(person)}
    `);
  }

  public async takeOutMentions(person: PersonAddresses, ids: readonly string[]): Promise<string[]> {
    const others = withoutTheirs(person, presses);
    const changed = await this.prisma.$queryRaw(Prisma.sql`
      UPDATE "lead_message" AS m
      SET "lostPresses" = ${others}, "bounces" = ${withoutTheirs(person, Prisma.sql`m."bounces"`)},
        "sendTo" = iif(m."direction" = 'incoming', m."sentFrom", m."sendTo"),
        "state" = CASE
          WHEN m."state" NOT IN (${notFound}, ${unchecked}) OR m."unsureSince" IS NOT NULL
            OR ${others} <> '[]' THEN m."state"
          WHEN m."failure" IN ('came_back', 'wrong_address') THEN ${bounced}
          ELSE ${failed}
        END,
        "updatedAt" = ${new Date()}
      WHERE ${isOneOf(ids)} AND ${hasTheirMention(person)}
      RETURNING "id"
    `);

    return parseRawRows("takeOutMentions", IdRowSchema, changed).map(({ id }) => id);
  }

  public async forgetText(person: PersonAddresses, id: string): Promise<number> {
    const isBest = Prisma.sql`l."channel" IS m."channel"`;

    return this.prisma.$executeRaw(Prisma.sql`
      UPDATE "lead" AS l
      SET "messages" = json_remove(l."messages", '$.' || m."channel"),
        "sentText" = iif(${isSentText}, NULL, l."sentText"),
        "sentChannel" = iif(${isSentText}, NULL, l."sentChannel"),
        "channel" = iif(${isBest}, NULL, l."channel"),
        "channelReason" = iif(${isBest}, NULL, l."channelReason"), "updatedAt" = ${new Date()}
      FROM "lead_message" m
      WHERE m."id" = ${id} AND m."leadId" = l."id" AND ${isTheirMessage(person)} AND ${holdsText}
    `);
  }

  public async bringBackOthers(person: PersonAddresses, ids: readonly string[]): Promise<number> {
    const lost = (field: string) => Prisma.sql`${presses} ->> ${`$[0].${field}`}`;

    return this.prisma.$executeRaw(Prisma.sql`
      UPDATE "lead_message" AS m
      SET "id" = ${newUuid}, "pressId" = ${newUuid}, "state" = ${unchecked}, "failure" = NULL,
        "text" = ${lost("text")}, "subject" = ${lost("subject")}, "sendTo" = ${lost("sendTo")},
        "personId" = ${lost("personId")},
        "unsureSince" = replace(${lost("since")}, 'Z', '+00:00'),
        "occurredAt" = replace(${lost("until")}, 'Z', '+00:00'),
        "lostPresses" = json_remove(${presses}, '$[0]'), "recordedAt" = NULL, "sentFrom" = NULL,
        "unipileMessageId" = NULL, "messageId" = NULL, "threadId" = NULL,
        "updatedAt" = ${new Date()}
      WHERE ${isOneOf(ids)} AND ${presses} <> '[]' AND ${isTheirMessage(person)}
    `);
  }

  public async deleteMessages(person: PersonAddresses, ids: readonly string[]): Promise<number> {
    return this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM "lead_message" AS m WHERE ${isOneOf(ids)} AND ${isTheirMessage(person)}
    `);
  }

  public async deleteConnections(person: PersonAddresses, ids: readonly string[]): Promise<number> {
    return this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM "lead_connection" AS o
      WHERE ${isIn(Prisma.sql`o."id"`, ids)} AND ${isTheirConnection(person)}
    `);
  }
}
