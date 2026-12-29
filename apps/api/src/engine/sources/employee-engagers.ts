import { type CampaignProduct, type PeopleLimit, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { authorProfileUrlOf } from "../person.js";
import { competitorKey } from "../profile/searches.js";
import type { NewSignal, PollResult } from "./adapter.js";
import { countsOf, POST_MIN_AGE_MS, turnsOf } from "./due-posts.js";
import { type ActiveEmployee, memberUrlOf } from "./employee-ranking.js";
import {
  type CompetitorQuery,
  employeesTreg,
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

export interface EmployeesReading {
  /** When the poll that asked for this job began. */
  asOf: Date;
  query: CompetitorQuery;
  runId: string;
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

/** One employee's posts, from those that are due to those that were read. */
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
  /** The addresses of everybody on the list, who never become leads. */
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

async function roomAt({ asOf, query }: EmployeesReading): Promise<PeopleRoom> {
  const leftOf = async ({ max, since }: PeopleLimit) =>
    max - (await repositories.signal.countEmployeeSignals(query.id, since));
  const { month, read } = limitsAt(asOf);
  const [inMonth, inRead] = await Promise.all([leftOf(month), leftOf(read)]);

  return inMonth < inRead ? { left: inMonth, limit: "month" } : { left: inRead, limit: "read" };
}

function competitorName(
  followers: readonly CampaignProduct[],
  { domain, linkedinUrl }: CompetitorQuery["spec"],
): string {
  const followed = followers
    .flatMap(({ competitors }) => competitors)
    .find(
      (competitor) =>
        competitorKey(competitor) === domain || competitor.linkedinUrl === linkedinUrl,
    );

  return followed?.name ?? domain;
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

/** One post of each person, then a second of each, then a third, the most active person first. */
function inTurns(people: readonly PostsOfOne[], onTopic: ReadonlySet<OwnPost>): PostTurn[] {
  const chosen = people.map((of) =>
    of.due
      .filter((post) => onTopic.has(post))
      .toSorted((left, right) => discussion(right) - discussion(left))
      .slice(0, postLimits.read)
      .map((post) => ({ of, post })),
  );

  return Array.from({ length: postLimits.read }, (_, turn) =>
    chosen.flatMap((posts) => posts.slice(turn, turn + 1)),
  ).flat();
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

  const comments = commentCount === 0 ? [] : await lists.read(async () => reader.comments(post));
  const hasRoom = peopleIn({ comments, reactions: [] }).length < left;
  const reactions =
    likes === 0 || !hasRoom ? [] : await lists.read(async () => reader.reactions(post));
  const signals = peopleIn({ comments, reactions }).slice(0, left);

  counts.comments += comments.length;
  counts.people += signals.length;
  counts.posts += lists.isStopped() ? 0 : 1;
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

    if (left <= 0 || reads.lists.isStopped()) {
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

/** Turns the people who engaged with the employees' due posts into signals, within every limit. */
export async function readEmployeeEngagers(
  people: readonly ActiveEmployee[],
  reading: EmployeesReading,
): Promise<Pick<PollResult, "peopleLimits" | "signals">> {
  const { asOf, query, runId } = reading;
  const { id: queryId, spec } = query;
  const run = { queryId, runId };
  const room = await roomAt(reading);
  const posts = people.map((person) => withDuePosts(person, reading));
  const asked = posts.flatMap(({ due }) =>
    room.left > 0 ? due.slice(0, postLimits.askedAbout) : [],
  );
  const followers = await repositories.campaign.listPayingFollowers(queryId, postLimits.products);
  const competitor = competitorName(followers, spec);
  const onTopic = await onTopicPosts(asked, {
    competitor: { domain: spec.domain, name: competitor },
    products: followers,
    queryId,
  });
  const signals = await readTurns(
    inTurns(posts, onTopic),
    {
      competitor,
      lists: listReads(run, "competitor_employee_engagers"),
      reader: tregEngagerReader(employeesTreg(run)),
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
