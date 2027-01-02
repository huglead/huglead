import type {
  ContactSearches,
  LeadMessages,
  LeadStatus,
  RejectionCode,
  ShownLeadStatus,
  SignalSource,
} from "@huglead/storage-values";
import {
  ContactSearchesSchema,
  foundLeadStatuses,
  LeadMessagesSchema,
  LeadStatusSchema,
  RejectionCodeSchema,
  ShownLeadStatusSchema,
  SignalKind,
  SignalKindSchema,
} from "@huglead/storage-values";
import type { Company, Lead as LeadRow, Person, Signal } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import {
  chunkBoundParameters,
  collectChunked,
  countChunked,
  decodeJsonColumn,
  decodeStringList,
} from "../d1-columns.js";
import { accountLeadCountSql, accountOrganizationIdsSql } from "./account-leads.js";
import { notApproached } from "./approached.js";
import { payingOrganization, paysSql } from "./live-subscriber.js";
import {
  type CampaignIds,
  campaignOfGradeSql,
  campaignOfLeadSql,
  ofCampaign,
} from "./of-campaign.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";
import { hasOpenReply } from "./running-sequence.js";

interface DecodedColumns {
  campaignId: string;
  contactRejected: string[];
  contactSearches: ContactSearches;
  messages: LeadMessages;
  rejectionCode: RejectionCode | null;
}

export type Lead = Omit<LeadRow, keyof DecodedColumns> & DecodedColumns;

export type LeadWithContext = Lead & {
  contactPerson: (Person & { employer: Company | null }) | null;
  person: Person | null;
  topSignal: Signal | null;
};

type LeadColumns = Pick<
  Lead,
  "campaignId" | "personKey" | "productId" | "organizationId" | "topScore" | "topSignalId"
>;

export interface LeadUpsert extends LeadColumns {
  accountLimit: number | null;
}

export type LeadPlace = Pick<Lead, "campaignId" | "topScore" | "topSignalId">;

type FoundPlace = LeadPlace & Pick<Lead, "personKey" | "productId">;

type LeadPlaceState = LeadPlace & Pick<Lead, "id"> & { statuses: readonly LeadStatus[] };

interface AccountLimitInput {
  accountLimit: number;
  now: Date;
  organizationId: string;
}

interface ListPostTextsInput {
  foundSince: Date;
  productId: string;
}

export interface LeadIdentityInput {
  name: string | null;
  productId: string;
  profileUrls: readonly string[];
}

export type LeadUpdate = Omit<Prisma.LeadUncheckedUpdateManyInput, keyof DecodedColumns> &
  Partial<DecodedColumns>;

type LeadOutcomeState = Pick<
  Lead,
  "id" | "rejectionCode" | "rejectionReason" | "sentChannel" | "sentText" | "status"
>;

export type LeadDraftState = Pick<Lead, "draftFailedAt" | "draftRequestedAt" | "id">;

export type LeadContactState = Pick<Lead, "id"> &
  Partial<
    Pick<
      Lead,
      | "contactPersonId"
      | "contactRequestedAt"
      | "contactSearchedAt"
      | "editedCompany"
      | "editedEmail"
      | "editedLinkedinUrl"
      | "editedLocation"
      | "editedName"
      | "editedPosition"
      | "editedXUrl"
      | "personId"
    >
  > & { statuses?: readonly LeadStatus[] };

export type MessageRecipient = Pick<
  Lead,
  "campaignId" | "contactPersonId" | "editedName" | "id" | "personId"
>;

export interface NewMessages {
  best: Pick<Lead, "channel" | "channelReason"> | null;
  messages: LeadMessages;
}

interface ContactSearchRequest {
  now: Date;
  requestedBefore: Date;
}

export interface LeadListInput {
  campaignId?: string;
  changedAfter?: Date;
  limit: number;
  skip?: number;
  statuses: readonly LeadStatus[];
  organizationId: string;
}

interface KeysVersion {
  keysVersion: number;
}

interface StaleKeysInput extends KeysVersion {
  limit: number;
}

interface KeysWritten extends KeysVersion {
  keysAt: Date;
}

export interface LeadKeys {
  companyKey: string | null;
  contactKey: string;
  id: string;
  searchKey: string;
}

export interface ScoreRange {
  below: number | null;
  from: number | null;
}

export interface LeadMatchInput {
  campaignIds: readonly string[];
  organizationId: string;
  scores: readonly ScoreRange[];
  search: string | null;
  sources: readonly SignalSource[];
}

export interface LeadPageInput extends LeadMatchInput {
  direction: "asc" | "desc";
  limit: number;
  setsSequencesApart: boolean;
  skip: number;
  sort: LeadSort;
  statuses: readonly ShownLeadStatus[];
}

interface CampaignCountInput {
  organizationId: string;
  statuses: readonly LeadStatus[];
}

interface RecentLeadsInput {
  campaignId: string;
  limit: number;
  statuses: readonly LeadStatus[];
}

interface FirstLeadsInput {
  limit: number;
  productId: string;
}

export type HiddenLead = Pick<Lead, "createdAt" | "id" | "statusChangedAt">;

interface NextLeadsInput extends CampaignIds {
  afterId: string;
  limit: number;
  status: LeadStatus;
}

interface EmployerKeys {
  companyId: string;
  domains: readonly string[];
  linkedinUrls: readonly string[];
}

export type RecheckScope =
  { leadId: string } | { profileUrl: string } | { signalId: string } | EmployerKeys;

export interface LeadToRecheck extends LeadWithContext {
  exclusions: string[];
}

interface LeadMove {
  from: LeadStatus;
  to: Exclude<LeadStatus, "hidden">;
}

interface UnsentLeadsInput {
  campaignId: string;
  limit: number;
}

interface StuckLeadsInput {
  limit: number;
  now: Date;
  untouchedSince: Date;
}

interface WithoutFactsInput {
  createdBefore: Date;
  limit: number;
  triedBefore: Date;
}

interface UncheckedLinksInput {
  createdBefore: Date;
  limit: number;
}

export type StuckLead = z.infer<typeof StuckLeadRowSchema>;

export interface LeadWindow {
  createdBefore: Date;
  createdSince: Date;
  statuses: readonly LeadStatus[];
}

interface TopLeadsInput extends LeadWindow {
  limit: number;
  organizationId: string;
}

interface TopLeads {
  count: number;
  leads: LeadWithContext[];
}

interface UpsertedLead {
  lead: Lead;
  created: boolean;
  moved: boolean;
}

const leadContext = {
  contactPerson: { include: { employer: true } },
  person: true,
  topSignal: true,
} satisfies Prisma.LeadInclude;

const personFacts = {
  avatarUrl: true,
  company: true,
  companyId: true,
  email: true,
  enrichedAt: true,
  foundCompanyId: true,
  headline: true,
  linkedinUrl: true,
  location: true,
  name: true,
  profileUrl: true,
  role: true,
  xUrl: true,
} satisfies Prisma.PersonSelect;

const unsentLead = {
  id: true,
  channel: true,
  messages: true,
  namedCompanyId: true,
  personKey: true,
  editedCompany: true,
  editedEmail: true,
  editedLinkedinUrl: true,
  editedLocation: true,
  editedName: true,
  editedPosition: true,
  editedXUrl: true,
  contactPerson: { select: { ...personFacts, employer: { select: { domain: true } } } },
  person: { select: personFacts },
  topSignal: {
    select: {
      authorHandle: true,
      authorHeadline: true,
      authorName: true,
      companyDomain: true,
      companyName: true,
      externalId: true,
      kind: true,
      parentUrl: true,
      postedAt: true,
      source: true,
      url: true,
    },
  },
} satisfies Prisma.LeadSelect;

type UnsentLeadRow = Prisma.LeadGetPayload<{ select: typeof unsentLead }>;

export type UnsentLead = Omit<UnsentLeadRow, "messages"> & Pick<Lead, "messages">;

const StoredRejectionCodeSchema = RejectionCodeSchema.nullable();

const StuckLeadRowSchema = z.object({
  id: z.string(),
  createdAt: z.coerce.date(),
});

const LeadTextRowSchema = z.object({
  kind: SignalKindSchema,
  leadId: z.string(),
  personKey: z.string(),
  source: z.string(),
  text: z.string(),
});

export type LeadText = z.infer<typeof LeadTextRowSchema>;

const LeadToRecheckRowSchema = IdRowSchema.extend({
  exclusions: z
    .string()
    .transform((list): unknown => JSON.parse(list))
    .pipe(z.array(z.string())),
});

const isWaitingOrReadySql = Prisma.sql`l."status" IN ('new', 'ready')`;

const personalKeySql = Prisma.sql`(
  l."personKey" GLOB 'https://linkedin.com/in/*' OR l."personKey" GLOB 'https://x.com/*'
  OR l."personKey" GLOB 'https://reddit.com/user/*'
)`;

const companyKeySql = Prisma.sql`(
  l."personKey" GLOB 'company:*' OR (
    l."personKey" GLOB 'https://linkedin.com/*' AND l."personKey" NOT GLOB 'https://linkedin.com/in/*'
  )
)`;

const openStatuses = foundLeadStatuses.filter((status) => status !== "new");

const hasUncheckedLinksSql = Prisma.sql`(
  l."linksCheckedAt" IS NULL AND l."personKey" GLOB 'https://reddit.com/user/*'
  AND l."status" IN (${Prisma.join(openStatuses)}) AND l."contactPersonId" IS NULL
  AND coalesce(
    l."editedCompany", l."editedEmail", l."editedLinkedinUrl", l."editedLocation", l."editedName",
    l."editedPosition", l."editedXUrl"
  ) IS NULL
)`;

const CountRowsSchema = z.tuple([z.object({ count: z.number() })]);

const StatusCountRowSchema = z.object({ status: LeadStatusSchema, leads: z.number() });
const ShownCountRowSchema = z.object({ status: ShownLeadStatusSchema, leads: z.number() });
const CampaignCountRowSchema = z.object({ campaignId: z.string(), leads: z.number() });

const NO_LEADS: Readonly<Record<LeadStatus, number>> = {
  new: 0,
  ready: 0,
  contacted: 0,
  replied: 0,
  meeting: 0,
  won: 0,
  rejected: 0,
  hidden: 0,
};

const statusRanks: Record<ShownLeadStatus, number> = {
  new: 0,
  ready: 1,
  in_sequence: 2,
  contacted: 3,
  replied: 4,
  meeting: 5,
  won: 6,
  rejected: 7,
  hidden: 8,
};

const signalKindRanks: Record<SignalKind, number> = {
  asking: 0,
  complaining: 1,
  describing: 2,
  engaging_own: 3,
  engaging: 4,
  job_change: 5,
  hiring: 6,
  funding: 7,
  launch: 8,
};

function rankSql(value: Prisma.Sql, ranks: Readonly<Record<string, number>>): Prisma.Sql {
  const cases = Object.entries(ranks).map(([name, rank]) => Prisma.sql`WHEN ${name} THEN ${rank}`);
  return Prisma.sql`CASE ${value} ${Prisma.join(cases, " ")} END`;
}

const shownKindSql = Prisma.sql`coalesce(
  (
    SELECT g."kind" FROM "signal_grade" g
    WHERE g."leadId" = l."id" AND g."signalId" = l."topSignalId"
      AND ${campaignOfGradeSql} = ${campaignOfLeadSql}
  ),
  (SELECT s."kind" FROM "signal" s WHERE s."id" = l."topSignalId")
)`;

const isInSequenceSql = Prisma.sql`(
  l."status" IN ('ready', 'contacted', 'replied', 'meeting')
  AND EXISTS (
    SELECT 1 FROM "sequence_lead" q
    WHERE q."leadId" = l."id" AND q."stepId" IS NOT NULL
      AND NOT ${hasOpenReply(Prisma.sql`q`)}
  )
)`;

function shownStatusSql(setsSequencesApart: boolean): Prisma.Sql {
  return setsSequencesApart
    ? Prisma.sql`iif(${isInSequenceSql}, 'in_sequence', l."status")`
    : Prisma.sql`l."status"`;
}

const sortSql = {
  company: Prisma.sql`l."companyKey"`,
  contact: Prisma.sql`l."contactKey"`,
  found: Prisma.sql`l."createdAt"`,
  score: Prisma.sql`l."topScore"`,
  signal: rankSql(shownKindSql, signalKindRanks),
};

type LeadSort = keyof typeof sortSql | "status";

const directionSql: Record<LeadPageInput["direction"], Prisma.Sql> = {
  asc: Prisma.sql`ASC`,
  desc: Prisma.sql`DESC`,
};

function scoreSql({ below, from }: ScoreRange): Prisma.Sql {
  return Prisma.sql`(
    ${from === null ? Prisma.sql`TRUE` : Prisma.sql`l."topScore" >= ${from}`}
    AND ${below === null ? Prisma.sql`TRUE` : Prisma.sql`l."topScore" < ${below}`}
  )`;
}

function sourceSql(sources: readonly SignalSource[]): Prisma.Sql {
  const names = Prisma.join([...sources]);

  return Prisma.sql`(
    EXISTS (
      SELECT 1 FROM "signal" s WHERE s."id" = l."topSignalId" AND s."source" IN (${names})
    )
    OR EXISTS (
      SELECT 1 FROM "signal_grade" g JOIN "signal" s ON s."id" = g."signalId"
      WHERE g."leadId" = l."id" AND s."source" IN (${names})
    )
  )`;
}

function matchSql({
  campaignIds,
  organizationId,
  scores,
  search,
  sources,
}: LeadMatchInput): Prisma.Sql {
  return Prisma.join(
    [
      Prisma.sql`l."organizationId" = ${organizationId}`,
      ...(search === null ? [] : [Prisma.sql`instr(l."searchKey", ${search}) > 0`]),
      ...(scores.length === 0 ? [] : [Prisma.sql`(${Prisma.join(scores.map(scoreSql), " OR ")})`]),
      ...(sources.length === 0 ? [] : [sourceSql(sources)]),
      ...(campaignIds.length === 0
        ? []
        : [Prisma.sql`${campaignOfLeadSql} IN (${Prisma.join(campaignIds)})`]),
    ],
    " AND ",
  );
}

export function leadsInWindow({ createdBefore, createdSince, statuses }: LeadWindow) {
  return {
    createdAt: { gte: createdSince, lt: createdBefore },
    status: { in: [...statuses] },
  } satisfies Prisma.LeadWhereInput;
}

function ofProfile(profileUrl: string, otherKeys: readonly string[]): Prisma.LeadWhereInput {
  return {
    OR: [
      { personKey: { in: [profileUrl, ...otherKeys] } },
      { person: { profileUrl } },
      { contactPerson: { profileUrl } },
      { editedLinkedinUrl: profileUrl },
      { editedXUrl: profileUrl },
    ],
  };
}

function decodeMessages(value: unknown): LeadMessages {
  return decodeJsonColumn("lead.messages", LeadMessagesSchema, value);
}

function toLead<T extends LeadRow>(row: T): Omit<T, keyof DecodedColumns> & DecodedColumns {
  return {
    ...row,
    campaignId: row.campaignId ?? row.productId,
    contactRejected: decodeStringList("lead.contactRejected", row.contactRejected),
    contactSearches: decodeJsonColumn(
      "lead.contactSearches",
      ContactSearchesSchema,
      row.contactSearches,
    ),
    messages: decodeMessages(row.messages),
    rejectionCode: decodeJsonColumn(
      "lead.rejectionCode",
      StoredRejectionCodeSchema,
      row.rejectionCode,
    ),
  };
}

function toUpdateData(data: LeadUpdate): Prisma.LeadUncheckedUpdateManyInput {
  const { messages, status } = data;

  return {
    ...data,
    ...(messages === undefined ? {} : { messages: decodeMessages(messages) }),
    ...(status === undefined ? {} : { statusChangedAt: new Date() }),
  };
}

function isOfPersonSql(profileUrl: string): Prisma.Sql {
  const person = Prisma.sql`(SELECT "id" FROM "person" WHERE "profileUrl" = ${profileUrl})`;

  return Prisma.sql`(
    l."personId" IN ${person}
    OR (l."personId" IS NULL AND l."personKey" = ${profileUrl})
    OR (l."contactPersonId" IN ${person} AND l."contactFromSite" IS NOT NULL)
  )`;
}

function isStaffSql({ companyId, domains, linkedinUrls }: EmployerKeys): Prisma.Sql {
  const sites = Prisma.sql`json_each(${JSON.stringify(domains)})`;
  const pages = Prisma.sql`json_each(${JSON.stringify(linkedinUrls)})`;

  return Prisma.sql`(
    l."personKey" IN (SELECT "value" FROM ${pages})
    OR l."personId" IN (
      SELECT p."id" FROM "company" o JOIN "person" p ON p."companyId" = o."id"
      WHERE p."foundCompanyId" = o."id" AND (
        o."id" = ${companyId} OR o."domain" IN (SELECT "value" FROM ${sites})
        OR o."linkedinUrl" IN (SELECT "value" FROM ${pages})
      )
    )
    OR EXISTS (
      SELECT 1 FROM "signal" s WHERE s."id" = l."topSignalId" AND (
        (s."kind" = 'job_change' AND EXISTS (
          SELECT 1 FROM ${sites} WHERE instr(lower(s."companyDomain"), "value") > 0
        ))
        OR (s."kind" = 'hiring' AND EXISTS (
          SELECT 1 FROM ${pages}
          WHERE instr(lower(s."parentUrl"), replace("value", 'https://linkedin.com', '')) > 0
        ))
      )
    )
  )`;
}

function isOfScopeSql(scope: Exclude<RecheckScope, { leadId: string }>): Prisma.Sql {
  if ("signalId" in scope) {
    return Prisma.sql`l."topSignalId" = ${scope.signalId}`;
  }

  return "profileUrl" in scope ? isOfPersonSql(scope.profileUrl) : isStaffSql(scope);
}

function isToRecheckSql(scope: RecheckScope): Prisma.Sql {
  return "leadId" in scope
    ? Prisma.sql`l."id" = ${scope.leadId}`
    : Prisma.sql`${isWaitingOrReadySql} AND ${isOfScopeSql(scope)}`;
}

export interface LeadDelegate {
  count(args: { where: Prisma.LeadWhereInput }): Promise<number>;
  findFirst<T extends Prisma.LeadFindFirstArgs>(
    args: Prisma.SelectSubset<T, Prisma.LeadFindFirstArgs>,
  ): Promise<Prisma.LeadGetPayload<T> | null>;
  findMany<T extends Prisma.LeadFindManyArgs>(
    args: Prisma.SelectSubset<T, Prisma.LeadFindManyArgs>,
  ): Promise<Array<Prisma.LeadGetPayload<T>>>;
  findUnique(args: { where: Prisma.LeadWhereUniqueInput }): Promise<LeadRow | null>;
  update(args: {
    where: { id: string };
    data: Prisma.LeadUncheckedUpdateManyInput;
  }): Promise<LeadRow>;
  updateMany(args: {
    where: Prisma.LeadWhereInput;
    data: Prisma.LeadUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface LeadRepositoryParams {
  lead: LeadDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

export class LeadRepository {
  public constructor(private readonly prisma: LeadRepositoryParams) {}

  public async upsertForPerson(
    { accountLimit, organizationId, ...found }: LeadUpsert,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<UpsertedLead | null> {
    const { campaignId, personKey, productId, topScore, topSignalId } = found;
    const now = new Date();
    const hasRoom =
      accountLimit === null
        ? Prisma.sql`TRUE`
        : Prisma.sql`${accountLeadCountSql(organizationId)} < ${accountLimit}`;
    const inserted = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "lead" (
        "id", "organizationId", "productId", "campaignId", "personKey", "topSignalId", "topScore",
        "status", "statusChangedAt", "messages", "createdAt", "updatedAt"
      )
      SELECT
        ${crypto.randomUUID()}, ${organizationId}, ${productId}, ${campaignId}, ${personKey},
        ${topSignalId}, ${topScore}, 'new', ${now}, '{}', ${now}, ${now}
      WHERE ${hasRoom}
      ON CONFLICT DO NOTHING
    `);
    const created = inserted > 0;
    const stored = { where: { productId_personKey: { productId, personKey } } };
    let improved = created ? null : await this.improve(found, tx);
    let row = await tx.lead.findUnique(stored);

    while (!created && improved === null && row?.status === "new" && row.topScore < topScore) {
      improved = await this.improve(found, tx);
      row = await tx.lead.findUnique(stored);
    }

    if (accountLimit !== null && (created || row === null)) {
      await this.markAccountAtLimit({ accountLimit, now, organizationId }, tx);
    }

    return row === null ? null : { lead: toLead(row), created, moved: improved === "moved" };
  }

  public async moveToCampaign(
    id: string,
    place: LeadPlace,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    return this.moveOthers(Prisma.sql`l."id" = ${id}`, place, tx);
  }

  public async countOfAccount(
    organizationId: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<number> {
    const rows = await tx.$queryRaw(
      Prisma.sql`SELECT ${accountLeadCountSql(organizationId)} AS "count"`,
    );

    const [{ count }] = CountRowsSchema.parse(rows);

    return count;
  }

  public async listPostTexts(
    { foundSince, productId }: ListPostTextsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadText[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      WITH "found" AS (
        SELECT "id", "topSignalId" FROM "lead"
        WHERE "productId" = ${productId} AND "createdAt" >= ${foundSince}
      ), "post" AS (
        SELECT "id" AS "leadId", "topSignalId" AS "signalId" FROM "found"
        UNION
        SELECT g."leadId", g."signalId"
        FROM "found" f JOIN "signal_grade" g ON g."leadId" = f."id"
      )
      SELECT l."id" AS "leadId", l."personKey", s."kind", s."source", s."text"
      FROM "post" p
      JOIN "lead" l ON l."id" = p."leadId"
      JOIN "signal" s ON s."id" = p."signalId"
      ORDER BY l."createdAt" ASC, l."id" ASC
    `);

    return parseRawRows("listPostTexts", LeadTextRowSchema, rows);
  }

  public async findById(
    id: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext | null> {
    const row = await tx.lead.findFirst({ where: { id }, include: leadContext });
    return row === null ? null : toLead(row);
  }

  public async findByIdAndOrganizationId(
    id: string,
    organizationId: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext | null> {
    const row = await tx.lead.findFirst({ where: { id, organizationId }, include: leadContext });
    return row === null ? null : toLead(row);
  }

  public async listByIds(
    ids: readonly string[],
    organizationId: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const rows = await collectChunked(ids, async (chunk) =>
      tx.lead.findMany({ where: { id: { in: chunk }, organizationId }, include: leadContext }),
    );

    return rows.map(toLead);
  }

  public async listOrganizationIds(
    ids: readonly string[],
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await collectChunked(ids, async (chunk) =>
      tx.lead.findMany({ where: { id: { in: chunk } }, select: { organizationId: true } }),
    );

    return [...new Set(rows.map(({ organizationId }) => organizationId))];
  }

  public async list(
    { campaignId, changedAfter, limit, skip, statuses, organizationId }: LeadListInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const rows = await tx.lead.findMany({
      where: {
        organizationId,
        status: { in: [...statuses] },
        statusChangedAt: { gte: changedAfter },
        ...(campaignId === undefined ? {} : ofCampaign(campaignId)),
      },
      include: leadContext,
      orderBy: [{ topScore: "desc" }, { createdAt: "desc" }, { id: "asc" }],
      skip,
      take: limit,
    });

    return rows.map(toLead);
  }

  public async listPage(
    { direction, limit, setsSequencesApart, skip, sort, statuses, ...match }: LeadPageInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const shown = shownStatusSql(setsSequencesApart);
    const order = sort === "status" ? rankSql(shown, statusRanks) : sortSql[sort];
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT l."id" FROM "lead" l
      WHERE ${matchSql(match)} AND ${shown} IN (${Prisma.join([...statuses])})
      ORDER BY ${order} ${directionSql[direction]} NULLS LAST, l."createdAt" DESC, l."id" ASC
      LIMIT ${limit} OFFSET ${skip}
    `);

    return this.listInOrder(parseRawRows("listPage", IdRowSchema, rows), tx);
  }

  public async listWithStaleKeys(
    { keysVersion, limit }: StaleKeysInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT l."id" FROM "lead" l
      LEFT JOIN "person" p ON p."id" = l."personId"
      LEFT JOIN "person" f ON f."id" = l."contactPersonId"
      LEFT JOIN "signal" s ON s."id" = l."topSignalId"
      WHERE l."keysAt" IS NULL OR l."keysVersion" IS NOT ${keysVersion}
        -- keysAt is earlier than the read, so a lead changed at that very moment has its keys.
        OR l."updatedAt" > l."keysAt"
        OR p."updatedAt" >= l."keysAt" OR f."updatedAt" >= l."keysAt"
        OR EXISTS (
          SELECT 1 FROM "company" c
          WHERE (
            c."id" = p."companyId" OR c."id" = f."companyId" OR c."id" = l."namedCompanyId"
            OR c."domain" = s."companyDomain" OR c."linkedinUrl" = l."personKey"
          ) AND c."updatedAt" >= l."keysAt"
        )
      ORDER BY l."keysAt" ASC, l."id" ASC
      LIMIT ${limit}
    `);

    return this.listInOrder(parseRawRows("listWithStaleKeys", IdRowSchema, rows), tx);
  }

  public async saveKeys(
    leads: readonly LeadKeys[],
    { keysAt, keysVersion }: KeysWritten,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<void> {
    for (const chunk of chunkBoundParameters(leads)) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "lead" SET
          "companyKey" = json_extract(k."value", '$.companyKey'),
          "contactKey" = json_extract(k."value", '$.contactKey'),
          "searchKey" = json_extract(k."value", '$.searchKey'),
          "keysAt" = ${keysAt},
          "keysVersion" = ${keysVersion}
        FROM json_each(${JSON.stringify(chunk)}) k
        WHERE "lead"."id" = json_extract(k."value", '$.id')
      `);
    }
  }

  public async listTopOfPayingOrganization(
    { limit, organizationId, ...window }: TopLeadsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<TopLeads> {
    const where = { ...leadsInWindow(window), organization: payingOrganization, organizationId };
    const count = await tx.lead.count({ where });
    const rows = await tx.lead.findMany({
      where,
      include: leadContext,
      orderBy: [{ topScore: "desc" }, { createdAt: "desc" }],
      take: limit,
    });

    return { count, leads: rows.map(toLead) };
  }

  public async listRecentByStatus(
    { campaignId, limit, statuses }: RecentLeadsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const rows = await tx.lead.findMany({
      where: { ...ofCampaign(campaignId), status: { in: [...statuses] } },
      include: leadContext,
      orderBy: { statusChangedAt: "desc" },
      take: limit,
    });

    return rows.map(toLead);
  }

  public async listIdsByStatus(
    productId: string,
    statuses: readonly LeadStatus[],
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.lead.findMany({
      where: { productId, status: { in: [...statuses] } },
      select: { id: true },
    });

    return rows.map(({ id }) => id);
  }

  public async listForRecheck(
    scope: RecheckScope,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadToRecheck[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT l."id",
        json_group_array(DISTINCT e."value") FILTER (WHERE e."value" IS NOT NULL) AS "exclusions"
      FROM "lead" l
      JOIN "campaign" c ON c."id" IN (
        SELECT ${campaignOfLeadSql}
        UNION SELECT ${campaignOfGradeSql} FROM "signal_grade" g WHERE g."leadId" = l."id"
      )
      LEFT JOIN json_each(c."exclusions") e
      WHERE l."id" IN (SELECT l."id" FROM "lead" l WHERE ${isToRecheckSql(scope)})
      GROUP BY l."id"
    `);
    const listed = parseRawRows("listForRecheck", LeadToRecheckRowSchema, rows);
    const leads = await this.listInOrder(listed, tx);

    return listed.flatMap(({ exclusions, id }) =>
      leads.filter((lead) => lead.id === id).map((lead) => ({ ...lead, exclusions })),
    );
  }

  public async listByIdentity(
    { name, productId, profileUrls }: LeadIdentityInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const rows = await collectChunked(
      profileUrls,
      async (chunk) =>
        tx.lead.findMany({
          where: {
            productId,
            OR: [
              { personKey: { in: chunk } },
              { person: { profileUrl: { in: chunk } } },
              ...(name === null ? [] : [{ person: { name } }, { topSignal: { authorName: name } }]),
            ],
          },
          include: leadContext,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
      2,
    );

    return rows.map(toLead);
  }

  public async listUnsent(
    { campaignId, limit }: UnsentLeadsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<UnsentLead[]> {
    const rows = await tx.lead.findMany({
      where: { ...ofCampaign(campaignId), status: "ready" },
      select: unsentLead,
      orderBy: [{ topScore: "desc" }, { createdAt: "desc" }, { id: "asc" }],
      take: limit,
    });

    return rows.map((row) => ({ ...row, messages: decodeMessages(row.messages) }));
  }

  public async listFirstFound(
    { limit, productId }: FirstLeadsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const rows = await tx.lead.findMany({
      where: { productId, status: { not: "hidden" } },
      include: leadContext,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
    });

    return rows.map(toLead);
  }

  public async listHidden(
    productId: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<HiddenLead[]> {
    return tx.lead.findMany({
      where: { productId, status: "hidden" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { createdAt: true, id: true, statusChangedAt: true },
    });
  }

  public async listNextByStatus(
    { afterId, campaignId, limit, productId, status }: NextLeadsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<LeadWithContext[]> {
    const isOfCampaign = ofCampaign(campaignId);
    const rows = await tx.lead.findMany({
      where: {
        OR: [isOfCampaign, { grades: { some: isOfCampaign } }],
        id: { gt: afterId },
        productId,
        status,
      },
      include: leadContext,
      orderBy: { id: "asc" },
      take: limit,
    });

    return rows.map(toLead);
  }

  public async countByStatus(
    organizationId: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<Record<LeadStatus, number>> {
    return this.countMatching(
      { campaignIds: [], organizationId, scores: [], search: null, sources: [] },
      tx,
    );
  }

  public async countMatching(
    match: LeadMatchInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<Record<LeadStatus, number>> {
    const counts = { ...NO_LEADS };
    const counted = await tx.$queryRaw(Prisma.sql`
      SELECT l."status", count(*) AS "leads" FROM "lead" l
      WHERE ${matchSql(match)}
      GROUP BY l."status"
    `);

    for (const { status, leads } of parseRawRows("countMatching", StatusCountRowSchema, counted)) {
      counts[status] = leads;
    }

    return counts;
  }

  public async countShown(
    match: LeadMatchInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<Record<ShownLeadStatus, number>> {
    const counts = { ...NO_LEADS, in_sequence: 0 };
    const counted = await tx.$queryRaw(Prisma.sql`
      SELECT ${shownStatusSql(true)} AS "status", count(*) AS "leads" FROM "lead" l
      WHERE ${matchSql(match)}
      GROUP BY 1
    `);

    for (const { leads, status } of parseRawRows("countShown", ShownCountRowSchema, counted)) {
      counts[status] = leads;
    }

    return counts;
  }

  public async listInSequence(
    ids: readonly string[],
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT l."id" FROM "lead" l
      WHERE l."id" IN (SELECT "value" FROM json_each(${JSON.stringify(ids)}))
        AND ${isInSequenceSql}
    `);

    return parseRawRows("listInSequence", IdRowSchema, rows).map(({ id }) => id);
  }

  public async countByCampaign(
    { organizationId, statuses }: CampaignCountInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<Map<string, number>> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT ${campaignOfLeadSql} AS "campaignId", count(*) AS "leads" FROM "lead" l
      WHERE l."organizationId" = ${organizationId}
        AND l."status" IN (${Prisma.join([...statuses])})
      GROUP BY 1
    `);

    return new Map(
      parseRawRows("countByCampaign", CampaignCountRowSchema, rows).map(({ campaignId, leads }) => [
        campaignId,
        leads,
      ]),
    );
  }

  public async countWithoutEngagement(
    campaignId: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<number> {
    return tx.lead.count({
      where: {
        ...ofCampaign(campaignId),
        status: { in: [...foundLeadStatuses] },
        NOT: { topSignal: { kind: { in: [SignalKind.engaging, SignalKind.engaging_own] } } },
      },
    });
  }

  public async update(
    id: string,
    data: LeadUpdate,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<Lead> {
    return toLead(await tx.lead.update({ where: { id }, data: toUpdateData(data) }));
  }

  public async updateIfStatus(
    id: string,
    statuses: readonly LeadStatus[],
    data: LeadUpdate,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.lead.updateMany({
      where: { id, status: { in: [...statuses] } },
      data: toUpdateData(data),
    });

    return count > 0;
  }

  public async moveStatus(
    ids: readonly string[],
    { from, to }: LeadMove,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const now = new Date();
    const moved = await collectChunked(ids, async (chunk) => {
      const rows = await tx.$queryRaw(Prisma.sql`
        UPDATE "lead" SET "status" = ${to}, "statusChangedAt" = ${now}, "updatedAt" = ${now}
        WHERE "status" = ${from} AND "id" IN (${Prisma.join(chunk)})
        RETURNING "id"
      `);

      return parseRawRows("moveStatus", IdRowSchema, rows);
    });

    return moved.map(({ id }) => id);
  }

  public async hideUnlessApproached(
    ids: readonly string[],
    from: LeadStatus,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await countChunked(ids, async (chunk) => {
      const { count } = await tx.lead.updateMany({
        where: { ...notApproached, id: { in: chunk }, status: from },
        data: toUpdateData({ status: LeadStatusSchema.enum.hidden }),
      });

      return count;
    });
  }

  public async takeBackUnlessApproached(
    id: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.lead.updateMany({
      where: { ...notApproached, id, status: "ready" },
      data: toUpdateData({ status: "new" }),
    });

    return count > 0;
  }

  public async isApproached(id: string, tx: LeadRepositoryParams = this.prisma): Promise<boolean> {
    return (await tx.lead.count({ where: { id, NOT: notApproached } })) > 0;
  }

  public async linkNamedCompany(
    id: string,
    namedCompanyId: string,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.lead.updateMany({ where: { id }, data: { namedCompanyId } });
  }

  public async takeStuck(
    { limit, now, untouchedSince }: StuckLeadsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<StuckLead[]> {
    const taken = await tx.$queryRaw(Prisma.sql`
      UPDATE "lead" SET "updatedAt" = ${now}
      WHERE "id" IN (
        SELECT l."id" FROM "lead" l
        JOIN "organization" o ON o."id" = l."organizationId" AND o."deletedAt" IS NULL
        WHERE l."status" = 'new' AND ${paysSql} AND l."updatedAt" <= ${untouchedSince}
          AND unixepoch(${now}) - unixepoch(l."updatedAt")
            >= unixepoch(l."updatedAt") - unixepoch(l."statusChangedAt")
        ORDER BY l."topScore" DESC, l."id"
        LIMIT ${limit}
      )
      RETURNING "id", "createdAt"
    `);

    return parseRawRows("takeStuck", StuckLeadRowSchema, taken);
  }

  public async listIdsWithoutFacts(
    { createdBefore, limit, triedBefore }: WithoutFactsInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT l."id" FROM "lead" l
      JOIN "organization" o ON o."id" = l."organizationId" AND o."deletedAt" IS NULL
      LEFT JOIN "person" p
        ON p."id" = l."personId" OR (l."personId" IS NULL AND p."profileUrl" = l."personKey")
      WHERE l."status" IN (${Prisma.join(foundLeadStatuses)}) AND l."createdAt" < ${createdBefore}
        AND ${paysSql}
        AND CASE WHEN p."id" IS NULL THEN ${personalKeySql}
          ELSE NOT ${companyKeySql} AND p."updatedAt" < ${triedBefore}
            AND (l."personId" IS NULL OR p."enrichedAt" IS NULL)
        END
      -- Random, so leads whose lookup keeps failing never hold back the others.
      ORDER BY random()
      LIMIT ${limit}
    `);

    return parseRawRows("listIdsWithoutFacts", IdRowSchema, rows).map(({ id }) => id);
  }

  public async listIdsWithUncheckedLinks(
    { createdBefore, limit }: UncheckedLinksInput,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT l."id" FROM "lead" l
      JOIN "organization" o ON o."id" = l."organizationId" AND o."deletedAt" IS NULL
      LEFT JOIN "person" p ON p."id" = l."personId"
      WHERE ${hasUncheckedLinksSql} AND ${paysSql}
        AND (p."enrichedAt" IS NOT NULL OR l."createdAt" < ${createdBefore})
      ORDER BY l."createdAt" DESC, l."id"
      LIMIT ${limit}
    `);

    return parseRawRows("listIdsWithUncheckedLinks", IdRowSchema, rows).map(({ id }) => id);
  }

  public async takeLinksCheck(
    id: string,
    now: Date,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const taken = await tx.$executeRaw(Prisma.sql`
      UPDATE "lead" AS l SET "linksCheckedAt" = ${now}, "updatedAt" = ${now}
      WHERE l."id" = ${id} AND ${hasUncheckedLinksSql}
    `);

    return taken > 0;
  }

  public async updateIfOutcomeUnchanged(
    { id, rejectionCode, rejectionReason, sentChannel, sentText, status }: LeadOutcomeState,
    data: LeadUpdate,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.lead.updateMany({
      where: { id, rejectionCode, rejectionReason, sentChannel, sentText, status },
      data: toUpdateData(data),
    });

    return count > 0;
  }

  public async updateIfPlaceUnchanged(
    { campaignId, id, statuses, topScore, topSignalId }: LeadPlaceState,
    data: LeadUpdate,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.lead.updateMany({
      where: {
        ...ofCampaign(campaignId),
        ...(data.status === LeadStatusSchema.enum.hidden && notApproached),
        id,
        status: { in: [...statuses] },
        topScore,
        topSignalId,
      },
      data: toUpdateData(data),
    });

    return count > 0;
  }

  public async updateIfDraftUnchanged(
    { draftFailedAt, draftRequestedAt, id }: LeadDraftState,
    data: LeadUpdate,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.lead.updateMany({
      where: { draftFailedAt, draftRequestedAt, id },
      data: toUpdateData(data),
    });

    return count > 0;
  }

  public async requestContactSearch(
    id: string,
    { now, requestedBefore }: ContactSearchRequest,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.lead.updateMany({
      where: {
        id,
        OR: [{ contactRequestedAt: null }, { contactRequestedAt: { lt: requestedBefore } }],
      },
      data: { contactFailedAt: null, contactRequestedAt: now },
    });

    return count > 0;
  }

  public async updateIfContactUnchanged(
    { statuses, ...state }: LeadContactState,
    data: LeadUpdate,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.lead.updateMany({
      where: { ...state, ...(statuses !== undefined && { status: { in: [...statuses] } }) },
      data: toUpdateData(data),
    });

    return count > 0;
  }

  public async listContactSearches(
    personId: string,
    limit: number,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<ContactSearches[]> {
    const leads = await tx.lead.findMany({
      orderBy: { contactSearchedAt: "desc" },
      select: { contactSearches: true },
      take: limit,
      where: { contactSearchedAt: { not: null }, personId },
    });

    return leads.map(({ contactSearches }) =>
      decodeJsonColumn("lead.contactSearches", ContactSearchesSchema, contactSearches),
    );
  }

  public async saveMessages(
    { campaignId, contactPersonId, editedName, id, personId }: MessageRecipient,
    { best, messages }: NewMessages,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<void> {
    const now = new Date();

    for (const [channel, message] of Object.entries(decodeMessages(messages))) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "lead" AS l
        SET "messages" = json_set("messages", ${`$.${channel}`}, json(${JSON.stringify(message)})),
          "channel" = coalesce("channel", ${best?.channel ?? null}),
          "channelReason" = iif("channel" IS NULL, ${best?.channelReason ?? null}, "channelReason"),
          "updatedAt" = ${now}
        WHERE "id" = ${id} AND "status" IN ('ready', 'rejected')
          AND ${campaignOfLeadSql} = ${campaignId}
          AND "contactPersonId" IS ${contactPersonId} AND "editedName" IS ${editedName}
          AND (${personId} IS NULL OR "personId" = ${personId})
          AND coalesce(json_extract("messages", ${`$.${channel}.templateVersion`}), 0)
            < ${message.templateVersion}
      `);
    }
  }

  public async listByProfileUrl(
    profileUrl: string,
    otherKeys: readonly string[] = [],
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<Array<Pick<Lead, "id">>> {
    return tx.lead.findMany({ select: { id: true }, where: ofProfile(profileUrl, otherKeys) });
  }

  public async deleteByProfileUrl(
    profileUrl: string,
    otherKeys: readonly string[] = [],
    onlyIds: readonly string[] | null = null,
    tx: LeadRepositoryParams = this.prisma,
  ): Promise<number> {
    const person = Prisma.sql`SELECT "id" FROM "person" WHERE "profileUrl" = ${profileUrl}`;
    const isCounted =
      onlyIds === null
        ? Prisma.empty
        : Prisma.sql`AND "id" IN (SELECT "value" FROM json_each(${JSON.stringify(onlyIds)}))`;
    const deleted = await tx.$queryRaw(Prisma.sql`
      DELETE FROM "lead"
      WHERE (
        "personKey" IN (${Prisma.join([profileUrl, ...otherKeys])})
        OR "personId" IN (${person}) OR "contactPersonId" IN (${person})
        OR "editedLinkedinUrl" = ${profileUrl} OR "editedXUrl" = ${profileUrl}
      ) ${isCounted}
      RETURNING "id"
    `);

    return parseRawRows("deleteByProfileUrl", IdRowSchema, deleted).length;
  }

  private async improve(
    { personKey, productId, ...place }: FoundPlace,
    tx: LeadRepositoryParams,
  ): Promise<"moved" | "raised" | null> {
    const { campaignId, topScore, topSignalId } = place;
    const ofPerson = Prisma.sql`l."productId" = ${productId} AND l."personKey" = ${personKey}`;

    if (await this.moveOthers(ofPerson, place, tx)) {
      return "moved";
    }

    const outscored = {
      ...ofCampaign(campaignId),
      personKey,
      productId,
      topScore: { lt: topScore },
    };
    const { count } = await tx.lead.updateMany({
      where: { ...outscored, status: { in: ["new", "hidden"] } },
      data: { keysAt: null, topScore, topSignalId },
    });
    await tx.lead.updateMany({ where: outscored, data: { topScore } });

    return count > 0 ? "raised" : null;
  }

  private async moveOthers(
    ofLead: Prisma.Sql,
    { campaignId, topScore, topSignalId }: LeadPlace,
    tx: LeadRepositoryParams,
  ): Promise<boolean> {
    const now = new Date();
    const moved = await tx.$executeRaw(Prisma.sql`
      UPDATE "lead" AS l SET
        "campaignId" = ${campaignId}, "topScore" = ${topScore}, "topSignalId" = ${topSignalId},
        "channel" = NULL, "channelReason" = NULL, "draftFailedAt" = NULL,
        "draftRequestedAt" = NULL, "messages" = '{}', "keysAt" = NULL, "status" = 'new',
        "statusChangedAt" = iif(l."status" = 'new', l."statusChangedAt", ${now}),
        "updatedAt" = ${now}
      WHERE ${ofLead} AND ${campaignOfLeadSql} <> ${campaignId}
        AND (l."status" = 'hidden' OR (l."status" = 'new' AND l."topScore" < ${topScore}))
        AND NOT EXISTS (SELECT 1 FROM "sequence_lead" q WHERE q."leadId" = l."id")
    `);

    return moved > 0;
  }

  private async markAccountAtLimit(
    { accountLimit, now, organizationId }: AccountLimitInput,
    tx: LeadRepositoryParams,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "organization" SET "leadLimitReachedAt" = ${now}
      WHERE "id" IN (${accountOrganizationIdsSql(organizationId)})
        AND "leadLimitReachedAt" IS NULL
        AND ${accountLeadCountSql(organizationId)} >= ${accountLimit}
    `);
  }

  private async listInOrder(
    ids: ReadonlyArray<z.infer<typeof IdRowSchema>>,
    tx: LeadRepositoryParams,
  ): Promise<LeadWithContext[]> {
    const rows = await collectChunked(ids, async (chunk) =>
      tx.lead.findMany({
        where: { id: { in: chunk.map(({ id }) => id) } },
        include: leadContext,
      }),
    );
    const leads = new Map(rows.map((row) => [row.id, toLead(row)]));

    return ids.flatMap(({ id }) => leads.get(id) ?? []);
  }
}
