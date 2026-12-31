import { type PeopleLimit, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { inTurns } from "../in-turns.js";
import { authorProfileUrlOf } from "../person.js";
import type { NewSignal, PollResult } from "./adapter.js";
import { countsOf, POST_MIN_AGE_MS, turnsOf } from "./due-posts.js";
import { type ActiveEmployee, memberUrlOf } from "./employee-ranking.js";
import {
  type CompetitorQuery,
  type EmployeesTreg,
  type EmployeesTry,
  type ListReads,
  listReads,
} from "./employee-reads.js";
import {
  employeeWording,
  type EngagerReader,
  type OwnPost,
  type PostEngagers,
  toEngagingSignals,
} from "./linkedin-engager.js";
import { tregEngagerReader } from "./linkedin-treg.js";
import { onTopicPosts } from "./post-topics.js";

export interface EmployeesReading extends Omit<EmployeesTry, "queryId"> {
  asOf: Date;
  query: CompetitorQuery;
  treg: EmployeesTreg;
}

export interface CompetitorStaff {
  employer: string;
  people: ActiveEmployee[];
}

interface PeopleRoom {
  left: number;
  limit: "month" | "read";
}

interface ReadCounts {
  comments: number;
  people: number;
  posts: number;
  reactions: number;
}

interface PostsOfOne {
  counts: ReadCounts;
  due: OwnPost[];
  person: ActiveEmployee;
  skipped: Record<string, OwnPost[]>;
}

interface PostTurn {
  of: PostsOfOne;
  post: OwnPost;
}

interface EngagerReads {
  competitor: string;
  lists: ListReads;
  reader: EngagerReader;
  staff: ReadonlySet<string>;
}

const {
  budgetWindowMs,
  competitorEmployees: { people: peopleLimits, posts: postLimits },
} = engineConstants;

function limitsAt(asOf: Date): Record<PeopleRoom["limit"], PeopleLimit> {
  return {
    month: { max: peopleLimits.maxPerMonth, since: new Date(asOf.getTime() - budgetWindowMs) },
    read: { max: peopleLimits.maxPerRead, since: asOf },
  };
}

async function roomAt({ asOf: before, query }: EmployeesReading): Promise<PeopleRoom> {
  const { month, read } = limitsAt(before);
  const { since } = month;
  const taken = await repositories.signal.countEmployeeSignals(query.id, { before, since });
  const left = month.max - taken;

  return left < read.max ? { left, limit: "month" } : { left: read.max, limit: "read" };
}

function withDuePosts(person: ActiveEmployee, { asOf, query }: EmployeesReading): PostsOfOne {
  const { employeesReadAt } = query;
  const readUpTo =
    employeesReadAt === null ? null : new Date(employeesReadAt.getTime() - POST_MIN_AGE_MS);
  const { due = [], ...skipped } = turnsOf(person.posts, { at: asOf.getTime(), readUpTo });

  return { counts: { comments: 0, people: 0, posts: 0, reactions: 0 }, due, person, skipped };
}

function discussion({ engagement: { comments, likes } }: OwnPost): number {
  return [comments, likes].reduce<number>((total, count) => total + (count ?? 0), 0);
}

function postTurns(people: readonly PostsOfOne[], onTopic: ReadonlySet<OwnPost>): PostTurn[] {
  const chosen = people.map((of) =>
    of.due
      .filter((post) => onTopic.has(post))
      .toSorted((left, right) => discussion(right) - discussion(left))
      .slice(0, postLimits.read)
      .map((post) => ({ of, post })),
  );

  return inTurns(chosen);
}

function addressesOf({ employee, posts }: ActiveEmployee): string[] {
  const { memberUrl, profileUrl, searchUrl } = employee;
  return [memberUrl, profileUrl, searchUrl, ...posts.map(memberUrlOf)].filter(
    (url) => url !== null,
  );
}

function isByOneOf(addresses: ReadonlySet<string>, signal: NewSignal): boolean {
  const profileUrl = authorProfileUrlOf({ ...signal, source: "linkedin" });
  return [signal.authorMemberUrl, profileUrl].some((url) => addresses.has(url ?? ""));
}

async function readPost(
  { of: { counts, person }, post }: PostTurn,
  { competitor, lists, reader, staff }: EngagerReads,
  left: number,
): Promise<NewSignal[]> {
  const { comments: commentCount, likes } = post.engagement;
  const wording = employeeWording(post, person.employee, competitor);
  const peopleIn = (engagers: PostEngagers) =>
    toEngagingSignals(post, engagers, wording).filter((signal) => !isByOneOf(staff, signal));

  const paidComments =
    commentCount === 0 ? [] : await lists.read(async () => reader.comments(post));
  const comments = paidComments ?? [];
  const hasRoom = peopleIn({ comments, reactions: [] }).length < left;
  const paidReactions =
    likes === 0 || !hasRoom ? [] : await lists.read(async () => reader.reactions(post));
  const reactions = paidReactions ?? [];
  const signals = peopleIn({ comments, reactions }).slice(0, left);

  counts.comments += comments.length;
  counts.people += signals.length;
  counts.posts += paidComments === null || paidReactions === null ? 0 : 1;
  counts.reactions += reactions.length;

  return signals;
}

async function readTurns(
  turns: readonly PostTurn[],
  reads: EngagerReads,
  room: number,
): Promise<NewSignal[]> {
  const signals: NewSignal[] = [];

  for (const turn of turns) {
    const left = room - signals.length;

    if (left <= 0) {
      break;
    }

    signals.push(...(await readPost(turn, reads, left)));
  }

  await reads.lists.settle();
  return signals;
}

function logRead(
  queryId: string,
  { counts, due, person, skipped }: PostsOfOne,
  offTopic: number,
): void {
  const { posts: read, ...found } = counts;

  console.log(
    JSON.stringify({
      message: "posts_read",
      queryId,
      found: person.found,
      read,
      skipped: {
        ...countsOf(skipped),
        not_own: person.found - person.posts.length,
        off_topic: offTopic,
        left_out: due.length - offTopic - read,
      },
      ...found,
    }),
  );
}

export async function readEmployeeEngagers(
  { employer, people }: CompetitorStaff,
  reading: EmployeesReading,
): Promise<Pick<PollResult, "peopleLimits" | "signals">> {
  const { asOf, isLastTry, query, runId, treg } = reading;
  const { id: queryId, spec } = query;
  const room = await roomAt(reading);
  const posts = people.map((person) => withDuePosts(person, reading));
  const asked = posts.flatMap(({ due }) =>
    room.left > 0 ? due.slice(0, postLimits.askedAbout) : [],
  );
  const followers = await repositories.campaign.listPayingFollowers(queryId, postLimits.products);
  const onTopic = await onTopicPosts(asked, {
    competitor: { domain: spec.domain, name: employer },
    postsOf: "employees",
    products: followers,
    queryId,
    runId,
  });
  const signals = await readTurns(
    postTurns(posts, onTopic),
    {
      competitor: employer,
      lists: listReads({ isLastTry, queryId, runId }, "competitor_employee_engagers"),
      reader: tregEngagerReader(treg),
      staff: new Set(people.flatMap(addressesOf)),
    },
    room.left,
  );

  for (const ofOne of posts) {
    const isOffTopic = (post: OwnPost) => asked.includes(post) && !onTopic.has(post);
    logRead(queryId, ofOne, ofOne.due.filter(isOffTopic).length);
  }

  if (signals.length >= room.left) {
    console.log(JSON.stringify({ message: "people_limit_reached", queryId, limit: room.limit }));
  }

  return { peopleLimits: Object.values(limitsAt(asOf)), signals };
}
