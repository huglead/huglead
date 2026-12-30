import { time } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import {
  companyNameIn,
  hasMainJob,
  mostActiveFirst,
  toActiveEmployee,
  toCandidate,
  toListedEmployee,
  verdictOn,
  worksElsewhere,
} from "../../../../src/engine/sources/employee-ranking.js";
import { type OwnPost, OwnPostSchema } from "../../../../src/engine/sources/linkedin-engager.js";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const SINCE = new Date(NOW.getTime() - time.THIRTY_DAYS);
const SEARCH_URL = "https://linkedin.com/in/ACwAAExampleJane";
const COMPANIES = "https://linkedin.com/company";
const PAGE = {
  domain: "orbit.example",
  linkedinUrl: "https://linkedin.com/company/orbit-example",
  name: "Orbit Labs",
};

interface PostData {
  author?: object;
  content?: string;
  daysAgo?: number;
  msAgo?: number;
  repostedBy?: object | null;
}

function post({ author, daysAgo = 1, msAgo = 0, ...data }: PostData = {}): OwnPost {
  return OwnPostSchema.parse({
    id: "71",
    linkedinUrl: "https://www.linkedin.com/posts/jane-71",
    content: "We ship on Fridays.",
    author: {
      type: "profile",
      name: "Jane Doe",
      linkedinUrl:
        "https://www.linkedin.com/in/Jane-Doe?miniProfileUrn=urn%3Ali%3Afsd_profile%3AACoAAExampleJane",
      profileId: "ACoAAExampleJane",
      info: "VP Sales at Orbit",
      ...author,
    },
    postedAt: { timestamp: NOW.getTime() - daysAgo * time.ONE_DAY - msAgo },
    ...data,
  });
}

function position(title: string | null, companyName: string | null, current = true) {
  return { companyName, current, title };
}

function found(...currentPositions: ReturnType<typeof position>[]) {
  return { currentPositions, firstName: "Jane", lastName: "Doe", linkedinUrl: SEARCH_URL };
}

function judge(posts: readonly OwnPost[], name = "Jane Doe") {
  const candidate = { name, role: "VP Sales", searchUrl: SEARCH_URL };
  const person = toActiveEmployee(candidate, posts, SINCE);
  return { person, verdict: verdictOn(person, PAGE) };
}

function active(posts: readonly OwnPost[], name?: string) {
  const { person, verdict } = judge(posts, name);
  return verdict === "active" ? person : null;
}

describe("companyNameIn", () => {
  it("takes the name most of the people found share, however many jobs one person lists", () => {
    const people = [
      found(position("Host", "Side Show"), position("Guest", "Side Show")),
      found(position("Engineer", "Orbit Labs"), position("Owner", "Side Show")),
      found(position("VP Sales", "Orbit Labs")),
      found(position("Designer", "Orbit Labs")),
      found(position("Designer", null)),
    ];

    expect(companyNameIn(people, PAGE)).toBe("Orbit Labs");
    expect(companyNameIn([found()], PAGE)).toBeNull();
  });

  it.each([
    ["the website", "Orbit", { domain: "orbit.example", linkedinUrl: `${COMPANIES}/1234` }],
    ["the website with its ending", "Orbit.example", PAGE],
    ["the page", "Orbit Labs", { domain: "1234", linkedinUrl: `${COMPANIES}/orbit-labs` }],
    ["a word of the website", "Orbit Labs", PAGE],
    [
      "a part of the page",
      "Orbit, Inc.",
      { domain: "tryorbit.example", linkedinUrl: `${COMPANIES}/orbithq` },
    ],
    [
      "the page itself, not a part of it",
      "Nova Labs HQ",
      { domain: "novalabshq.example", linkedinUrl: `${COMPANIES}/novalabshq` },
    ],
    [
      "nothing, when only two letters are the same",
      null,
      { domain: "kestrel.example", linkedinUrl: `${COMPANIES}/kestrel` },
      "KE",
    ],
    ["nothing", null, { domain: "kestrel.example", linkedinUrl: `${COMPANIES}/kestrel` }],
    ["both", null, { domain: "nova.example", linkedinUrl: `${COMPANIES}/orbit-labs` }],
  ])(
    "takes of two names shared by as many people the one like %s",
    (_, name, page, other = "Orbit Labs") => {
      const people = [
        found(position("Founder", "Nova Labs"), position("Advisor", name ?? other)),
        found(position("Owner", "Side Show", false)),
      ];

      expect(companyNameIn(people, page)).toBe(name);
    },
  );
});

describe("a small company whose page has a longer name", () => {
  it("keeps the person who works there and has another job as well", () => {
    const page = { domain: "orbithq.example", linkedinUrl: `${COMPANIES}/orbithq` };
    const people = [found(position("VP Sales", "Orbit"), position("Host", "Side Show"))];
    const name = companyNameIn(people, page);
    const [candidate] = people.map((person) => toCandidate(person, name));

    expect(candidate).toMatchObject({ role: "VP Sales" });
    const person = candidate ? toActiveEmployee(candidate, [post()], SINCE) : null;
    expect(person).toMatchObject({ employee: { role: "VP Sales" }, recent: 1 });
    expect(verdictOn(person, { ...page, name: name ?? page.domain })).toBe("active");
  });
});

describe("toCandidate", () => {
  it.each([
    [
      "the job at the competitor",
      [position("Coach", "Other"), position("CTO", "Orbit Labs")],
      "CTO",
    ],
    [
      "the first current job without one",
      [position("Old", "Other", false), position("Coach", "Other")],
      "Coach",
    ],
    [
      "the main job of two there",
      [position("Board Member", "Orbit Labs"), position("CEO", "Orbit Labs")],
      "CEO",
    ],
    ["nothing without a title", [position(null, "Orbit Labs")], null],
    [
      "nothing when two other companies are named",
      [position("Founder", "Nova"), position("Coach", "Other")],
      null,
    ],
  ])("takes as the role %s", (_, positions, role) => {
    expect(toCandidate(found(...positions), "Orbit Labs")).toEqual({
      name: "Jane Doe",
      role,
      searchUrl: SEARCH_URL,
    });
  });

  it.each([
    ["Founder", "Advisor", false],
    ["Advisor", "CEO", true],
  ])("judges a %s elsewhere by the job as %s at the competitor", (other, role, isStaff) => {
    const person = found(position(other, "Nova"), position(role, "Orbit Labs"));
    const candidate = toCandidate(person, companyNameIn([person], PAGE));

    expect(candidate.role).toBe(role);
    expect(hasMainJob(candidate)).toBe(isStaff);
  });

  it("tells people who only advise, invest or sit on a board from those who work there", () => {
    const titles = ["Advisor", "Angel Investor", "Member, Customer Advisory Council", "VP Sales"];
    const working = titles.filter((title) =>
      hasMainJob(toCandidate(found(position(title, "Orbit Labs")), "Orbit Labs")),
    );

    expect(working).toEqual(["VP Sales"]);
    expect(hasMainJob({ name: "Jane Doe", role: null, searchUrl: SEARCH_URL })).toBe(true);
  });
});

describe("toActiveEmployee", () => {
  it("counts a person's own posts of the last 30 days and takes their addresses from them", () => {
    const posts = [
      post({ daysAgo: 30, msAgo: 1 }),
      post({ daysAgo: 30 }),
      post({ daysAgo: 2 }),
      post({ daysAgo: 1, repostedBy: { name: "Jane Doe" }, author: { name: "Someone Else" } }),
      post({ daysAgo: 1, author: { type: "company", name: "Orbit" } }),
      post({ daysAgo: 1, author: { linkedinUrl: "https://www.linkedin.com/in/co-author" } }),
      post({ daysAgo: 1, author: { linkedinUrl: null } }),
      post({ daysAgo: 1, author: { linkedinUrl: "https://www.linkedin.com/company/orbit" } }),
    ];

    expect(active(posts)).toEqual({
      employee: {
        memberUrl: "https://linkedin.com/in/ACoAAExampleJane",
        name: "Jane Doe",
        profileUrl: "https://linkedin.com/in/jane-doe",
        role: "VP Sales",
        searchUrl: SEARCH_URL,
      },
      found: 8,
      posts: [posts[2], posts[1], posts[0]],
      recent: 2,
    });
  });

  it("never takes a partner for the person, however many posts they wrote together", () => {
    const partner = {
      info: "Partner at Nova",
      linkedinUrl: "https://www.linkedin.com/in/jane-smith",
      name: "Jane Smith",
      profileId: "ACoAAExampleSmith",
    };
    const together = [post({ author: partner }), post({ author: partner })];

    expect(active([...together, post()])).toMatchObject({
      employee: { name: "Jane Doe", profileUrl: "https://linkedin.com/in/jane-doe" },
      recent: 1,
    });
    expect(active(together)).toBeNull();
  });

  it.each([
    ["Zoë Łukasz", "Zoe Lukasz", true],
    ["Jane Doe, MBA", "Jane Doe", true],
    ["Dr. Jane Doe 🚀", "Jane Doe", true],
    ["Jane Doe", "Jane Marie Doe PhD", true],
    ["Madonna", "madonna", true],
    ["Jane", "Jane Smith", false],
    ["Jane Doe", "John Doe", false],
    ["", "Jane Doe", false],
  ])("compares the name %j in the search with the author %j: %s", (name, author, isSame) => {
    expect(active([post({ author: { name: author } })], name) !== null).toBe(isSame);
  });

  it("counts a post that quotes another one as the person's own", () => {
    expect(active([post({ repostedBy: null })])).toMatchObject({ recent: 1 });
  });

  it("leaves out who only reposts, or posted nothing in the last 30 days", () => {
    expect(judge([]).verdict).toBe("no_own_posts");
    expect(judge([post({ repostedBy: { name: "Jane Doe" } })]).verdict).toBe("no_own_posts");
    expect(judge([post({ daysAgo: 31 })]).verdict).toBe("no_recent_posts");
  });

  it.each([
    ["VP Sales at Globex", false],
    ["VP Sales at Otter Labs", false],
    ["Ex-Orbit Labs, now VP Sales at Globex", false],
    ["Founder of Globex", false],
    ["CEO at Globex | VP Sales at Orbit Labs (2019-2022)", false],
    ["VP Sales at Orbit Labs", true],
    ["VP Sales at Orbit", true],
    ["VP Sales at orbit.example", true],
    ["Advisor at Globex | VP Sales at Orbit Labs", true],
    ["Helping teams plan their week", true],
    [null, true],
  ])("judges the headline %j", (info, isKept) => {
    const person = active([post({ author: { info, profileId: null } })]);

    expect(person !== null).toBe(isKept);
    expect(person?.employee.memberUrl ?? null).toBeNull();
  });
});

describe("toListedEmployee", () => {
  const employee = {
    memberUrl: "https://linkedin.com/in/ACoAAExampleJane",
    name: "Jane Doe",
    profileUrl: "https://linkedin.com/in/jane-before",
    role: "VP Sales",
    searchUrl: SEARCH_URL,
  };
  const renamed = { linkedinUrl: "https://www.linkedin.com/in/jane-now" };

  it("knows their own posts by either address, and nobody else's", () => {
    const old = post({ author: { ...renamed, profileId: null }, daysAgo: 1 });
    const own = [
      post({ author: renamed, daysAgo: 40 }),
      post({ author: { linkedinUrl: employee.profileUrl, profileId: null }, daysAgo: 3 }),
    ];
    const repost = post({ author: renamed, repostedBy: { name: "Jane Doe" } });

    expect(toListedEmployee(employee, [...own, old, repost], SINCE)).toEqual({
      employee,
      found: 4,
      posts: own.toReversed(),
      recent: 1,
    });
    expect(toListedEmployee({ ...employee, memberUrl: null }, [old], SINCE)).toMatchObject({
      posts: [],
    });
  });

  it("goes by the headline of the newest post, and keeps somebody without posts", () => {
    const left = { ...renamed, info: "VP Sales at Globex" };
    const stayed = { ...renamed, info: "VP Sales at Orbit Labs" };
    const isElsewhere = (...posts: OwnPost[]) =>
      worksElsewhere(toListedEmployee(employee, posts, SINCE), PAGE);

    expect(isElsewhere(post({ author: stayed, daysAgo: 9 }), post({ author: left }))).toBe(true);
    expect(isElsewhere(post({ author: left, daysAgo: 9 }), post({ author: stayed }))).toBe(false);
    expect(isElsewhere()).toBe(false);
  });
});

describe("mostActiveFirst", () => {
  function person(name: string, recent: number, daysAgo: number | null) {
    const employee = { memberUrl: null, name, profileUrl: name, role: null, searchUrl: name };
    return { employee, found: 9, posts: daysAgo === null ? [] : [post({ daysAgo })], recent };
  }

  it("ranks by the number of recent posts, then by who posted last", () => {
    const people = [
      person("two-earlier", 2, 3),
      person("silent", 0, null),
      person("none-recent", 0, 90),
      person("one", 1, 1),
      person("three", 3, 9),
      person("two-latest", 2, 2),
    ];

    expect(mostActiveFirst(people).map(({ employee }) => employee.name)).toEqual([
      "three",
      "two-latest",
      "two-earlier",
      "one",
      "none-recent",
      "silent",
    ]);
  });
});
