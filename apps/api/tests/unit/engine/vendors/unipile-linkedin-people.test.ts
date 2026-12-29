import { httpStatus, time } from "@huglead/shared/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  askToConnect,
  hasRequestWaiting,
  readPerson,
  requestRefusalOf,
} from "../../../../src/engine/vendors/unipile-linkedin-people.js";
import { UnipileError } from "../../../../src/engine/vendors/unipile.js";
import { env } from "../../../../src/env.js";
import { installFetchRoutes, routeOrigin } from "../../../helpers/fetch-routes.js";

let requests: Request[];

function answer(respond: (url: URL) => Response): void {
  routeOrigin("https://api.unipile.com", async (request) => {
    requests.push(request);
    return respond(new URL(request.url));
  });
}

function waitingFor(...ids: readonly string[]) {
  return ids.map((id) => ({
    id: `rr_${id}`,
    object: "RelationRequest",
    type: "sent",
    user: { id },
  }));
}

beforeEach(() => {
  requests = [];
  env.UNIPILE_API_KEY = "unipile-key";
  env.UNIPILE_BASE_URL = undefined;
  installFetchRoutes();
});

describe("readPerson", () => {
  it.each([
    [{ network_distance: "FIRST_DEGREE", relation_request_status: "PENDING" }, "connected"],
    [{ network_distance: "SECOND_DEGREE" }, "stranger"],
    [{ network_distance: "THIRD_DEGREE", relation_request_status: "WITHDRAWN" }, "stranger"],
    [
      {
        network_distance: "SECOND_DEGREE",
        relation_request: { type: "sent" },
        relation_request_status: "IGNORED",
      },
      "stranger",
    ],
    [{ network_distance: "SECOND_DEGREE", relation_request_status: "PENDING" }, "requested"],
    [{ network_distance: "SECOND_DEGREE", relation_request: { type: "sent" } }, "requested"],
    [
      {
        network_distance: "SECOND_DEGREE",
        relation_request: { type: "received" },
        relation_request_status: "PENDING",
      },
      "asked",
    ],
    [{ network_distance: "OUT_OF_NETWORK" }, "unreachable"],
    [{ network_distance: "SELF" }, "unreachable"],
    [{}, "unreachable"],
  ])("reads %j as %s", async (specifics, relation) => {
    answer(() => Response.json({ id: "p/1", specifics }));

    await expect(readPerson("acc/1", "odalys-müller")).resolves.toEqual({
      personId: "p/1",
      relation,
    });
    expect(requests[0]?.url).toBe(
      "https://api.unipile.com/v2/acc%2F1/users/odalys-m%C3%BCller?variant=linkedin_classic",
    );
  });

  it("guesses nothing from an answer it doesn't know", async () => {
    answer(() => Response.json({ id: "p_1" }));
    await expect(readPerson("acc_1", "odalys")).rejects.toThrow("can't be read");
  });
});

describe("askToConnect", () => {
  it("waits thirty seconds for a 201", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    answer(() => new Response("{}", { status: httpStatus.CREATED }));

    await expect(askToConnect("acc_1", "p_1")).resolves.toBeUndefined();
    expect(timeout).toHaveBeenCalledExactlyOnceWith(time.THIRTY_SECONDS);
    timeout.mockRestore();
  });

  it("takes no other success for an answer", async () => {
    answer(() => Response.json({ object: "RelationRequest" }));
    await expect(askToConnect("acc_1", "p_1")).rejects.toMatchObject({ type: null });
  });
});

describe("requestRefusalOf", () => {
  it.each([
    [
      "provider/conflict",
      "A relation request has already been sent to this user.",
      "already_asked",
    ],
    ["provider/conflict", "Something else", null],
    ["provider/usage_limit_reached", "", "limit_reached"],
    ["provider/unprocessable_entity", "… in the past 3 weeks.", "asked_recently"],
    ["provider/unprocessable_entity", "", null],
    ["provider/forbidden", "in the past 3 weeks", null],
  ])("reads %s, %j as %s", (type, detail, refusal) => {
    const err = new UnipileError("Unipile answered", {
      detail,
      status: httpStatus.UNPROCESSABLE_CONTENT,
      type,
    });
    expect(requestRefusalOf(err)).toBe(refusal);
  });

  it("knows nothing about other errors", () => {
    expect(requestRefusalOf(new Error("already been sent"))).toBeNull();
  });
});

describe("hasRequestWaiting", () => {
  function pages(
    ...found: ReadonlyArray<{ ids: readonly string[]; next?: string; total?: number }>
  ) {
    answer(() => {
      const { ids, next, total } = found[requests.length - 1] ?? { ids: [] };
      return Response.json({ data: waitingFor(...ids), next_cursor: next, total_count: total });
    });
  }

  it("finds someone on a later page", async () => {
    pages({ ids: ["p_1", "p_2"] }, { ids: ["p_3"] });

    await expect(hasRequestWaiting("acc_1", "p_3")).resolves.toBe(true);
    expect(requests.map(({ url }) => new URL(url).searchParams.get("offset"))).toEqual(["0", "2"]);
  });

  it("needs an empty page to say no, because a page may be short", async () => {
    pages({ ids: ["p_1"], total: 1 }, { ids: [] });

    await expect(hasRequestWaiting("acc_1", "p_3")).resolves.toBe(false);
    expect(requests).toHaveLength(2);
  });

  it("follows cursors where there are some, to the last one", async () => {
    pages({ ids: ["p_1"], next: "c_1" }, { ids: ["p_2"] });

    await expect(hasRequestWaiting("acc_1", "p_3")).resolves.toBe(false);
    const last = new URL(requests[1]?.url ?? "").searchParams;
    expect([last.get("cursor"), last.get("offset")]).toEqual(["c_1", null]);
  });

  it("doesn't say no when the list is shorter than it says, or never ends", async () => {
    pages({ ids: ["p_1"], total: 9 }, { ids: [], total: 9 });
    await expect(hasRequestWaiting("acc_1", "p_3")).rejects.toThrow("too short");

    requests = [];
    answer(() => Response.json({ data: waitingFor("p_1") }));
    await expect(hasRequestWaiting("acc_1", "p_3")).rejects.toThrow("too short");
    expect(requests).toHaveLength(10);
  });
});
