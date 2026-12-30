import { httpStatus, time } from "@huglead/shared/constants";
import { answerFetch } from "./fetch-routes.js";

type PeopleList = "comments" | "reactions";

export function daysAgo(days: number): number {
  return Date.now() - days * time.ONE_DAY;
}

export function postUrl(id: string): string {
  return `https://www.linkedin.com/posts/orbit-example_week-activity-${id}-AbCd`;
}

export function commentUrl(id: string): string {
  return `https://www.linkedin.com/feed/update/urn:li:activity:71?commentUrn=${id}`;
}

export function person(name: string, data: object = {}) {
  return {
    id: `ACoAAExample${name}`,
    name: `${name} Example`,
    linkedinUrl: `https://www.linkedin.com/in/${name}-example`,
    position: "Operations lead at Example Works",
    pictureUrl: `https://media.licdn.com/${name}`,
    ...data,
  };
}

export function comment(id: string, actor: object, data: object = {}) {
  return {
    id,
    linkedinUrl: commentUrl(id),
    commentary: "We just moved away from this.",
    createdAtTimestamp: daysAgo(2),
    actor: { type: "profile", author: false, ...actor },
    ...data,
  };
}

export function reaction(actor: object) {
  return { id: "urn:li:fsd_reaction:example", reactionType: "LIKE", actor };
}

export function tregPage(elements: object[]): Response {
  return Response.json(
    { elements, status: httpStatus.OK },
    { headers: { "X-Treg-Cost-Micro": "4000" } },
  );
}

export function queueIsFull(): Response {
  return Response.json(
    { error: "Too many queued requests", status: httpStatus.TOO_MANY_REQUESTS, data: null },
    { headers: { "X-Treg-Cost-Micro": "0", "X-Treg-Result-State": "empty" } },
  );
}

export function answerPeople(list: PeopleList, id: string, answer: () => Response): Request[] {
  const params = new URLSearchParams({
    post: postUrl(id),
    ...(list === "comments" && { sortBy: "date" }),
    page: "1",
  });
  return answerFetch(
    `https://treg.to/call/harvestapi.linkedin.post.${list}?${params.toString()}`,
    answer,
  );
}
