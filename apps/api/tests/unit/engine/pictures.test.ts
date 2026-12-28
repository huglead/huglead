import { httpStatus } from "@huglead/shared/constants";
import fc from "fast-check";
import type { LookupAddress } from "node:dns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHRUNK_IMAGE, stallNextShrink } from "../../helpers/cloudflare-workers.js";
import { imageBytes } from "../../helpers/image-bytes.js";
import { newPerson } from "../../helpers/people.js";
import { answerImage, answerPage, clearPages } from "../../helpers/pinned-pages.js";

const PRIVATE_ADDRESSES = ["10.0.0.8", "127.0.0.1", "169.254.169.254", "192.168.1.1", "::1"];
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_STORED_BYTES = 1024 * 1024;

const { mockRepositories, mockStorage } = vi.hoisted(() => ({
  mockRepositories: { person: { replaceAvatar: vi.fn() } },
  mockStorage: { deletePublicObject: vi.fn(), putPublicObject: vi.fn() },
}));

vi.mock("node:dns/promises", () => ({
  lookup: async (hostname: string): Promise<LookupAddress[]> => {
    const [kind, index] = hostname.split(".");
    const address =
      kind === "private" ? (PRIVATE_ADDRESSES[Number(index)] ?? "10.0.0.1") : "93.184.216.34";

    return [{ address, family: address.includes(":") ? 6 : 4 }];
  },
}));

vi.mock("@huglead/db", () => ({ repositories: mockRepositories }));

vi.mock("../../../src/env.js", () => ({ env: { CDN_URL: "https://cdn.test/" } }));

vi.mock("../../../src/lib/error-reporting.js", () => ({
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

vi.mock("../../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../../helpers/pinned-pages.js")).createPageAgent,
}));

vi.mock("../../../src/services/storage.service.js", () => ({ storageService: mockStorage }));

const { reportError } = await import("../../../src/lib/error-reporting.js");
const { copyPhoto, isDefaultPicture } = await import("../../../src/engine/pictures.js");

const PERSON = newPerson({ profileUrl: "https://x.com/robin" });

function redirectTo(url: string): Response {
  return new Response(null, { status: httpStatus.FOUND, headers: { Location: url } });
}

beforeEach(() => {
  vi.clearAllMocks();
  clearPages();
  mockRepositories.person.replaceAvatar.mockResolvedValue(true);
});

describe("isDefaultPicture", () => {
  it.each([
    ["https://www.redditstatic.com/avatars/defaults/v2/avatar_default_3.png", true],
    ["https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png", true],
    ["https://static.licdn.com/aero-v1/sc/h/9c8pery4andzj6ohjkjp54ma2", true],
    ["https://www.linkedin.com/images/ghosts/person.png", true],
    ["https://styles.redditmedia.com/t5_abc/styles/profileIcon_robin.png", false],
    ["https://pbs.twimg.com/profile_images/1/robin_200x200.jpg", false],
    ["https://media.licdn.com/dms/image/v2/robin/profile-displayphoto-shrink_200_200", false],
  ])("says of %s: %s", (url, expected) => {
    expect(isDefaultPicture(url)).toBe(expected);
  });
});

describe("copyPhoto", () => {
  it("takes the first picture that is not a default one", async () => {
    const taken = answerImage("https://media.example/robin.png");

    await copyPhoto(
      PERSON,
      [
        null,
        undefined,
        "https://www.redditstatic.com/avatars/x.png",
        "https://media.example/robin.png",
      ],
      1_000,
    );

    expect(taken).toHaveLength(1);
  });

  it("tries the next picture when the first one fails", async () => {
    answerPage(
      "https://media.example/gone.png",
      () => new Response(null, { status: httpStatus.NOT_FOUND }),
    );
    answerImage("https://media.example/robin.png", "image/png");

    await copyPhoto(
      PERSON,
      ["https://media.example/gone.png", "https://media.example/robin.png"],
      1_000,
    );

    expect(mockStorage.putPublicObject).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      imageBytes("image/png"),
      "image/png",
    );
    expect(mockRepositories.person.replaceAvatar).toHaveBeenCalledOnce();
  });

  it("gives up on a picture that is not shrunk in time twice, and tries the next one", async () => {
    const tries = answerPage(
      "https://media.example/large.png",
      () => new Response(imageBytes("image/png", MAX_STORED_BYTES + 1)),
    );
    answerImage("https://media.example/robin.png", "image/png");
    stallNextShrink();
    stallNextShrink();

    await copyPhoto(
      PERSON,
      ["https://media.example/large.png", "https://media.example/robin.png"],
      200,
    );

    expect(tries).toHaveLength(2);
    expect(mockStorage.putPublicObject).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      imageBytes("image/png"),
      "image/png",
    );
    expect(mockRepositories.person.replaceAvatar).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { personId: PERSON.id, phase: "copy_picture" },
    });
  });

  it("stops at the first picture that is copied", async () => {
    answerImage("https://media.example/robin.png");
    const next = answerImage("https://media.example/older.png");

    await copyPhoto(
      PERSON,
      ["https://media.example/robin.png", "https://media.example/older.png"],
      1_000,
    );

    expect(next).toEqual([]);
  });

  it("reads only public addresses up to 3 MB, keeps at most 1 MB, and serves it from our own CDN", async () => {
    const host = fc.oneof(
      {
        weight: 4,
        arbitrary: fc.nat(5).map((index) => ({ isPublic: true, name: `public.${String(index)}` })),
      },
      fc
        .nat(PRIVATE_ADDRESSES.length - 1)
        .map((index) => ({ isPublic: false, name: `private.${String(index)}` })),
    );

    await fc.assert(
      fc.asyncProperty(
        fc.array(host, { minLength: 1, maxLength: 5 }),
        fc.constantFrom(12, MAX_STORED_BYTES, MAX_STORED_BYTES + 1, MAX_BYTES, MAX_BYTES + 1),
        fc.constantFrom("image/jpeg", "image/png", "image/webp", null),
        fc.constantFrom("image/jpeg", "image/png", "image/svg+xml", "text/html"),
        async (hosts, size, actualType, statedType) => {
          vi.clearAllMocks();
          const body = actualType === null ? "<svg/>".padEnd(size) : imageBytes(actualType, size);
          const urls = hosts.map(({ name }, hop) => `https://${name}.example/${String(hop)}`);
          const requests = urls.map((url, hop) => {
            const next = urls[hop + 1];

            return answerPage(url, () =>
              next === undefined
                ? new Response(body, { headers: { "Content-Type": statedType } })
                : redirectTo(next),
            );
          });

          await copyPhoto(PERSON, [urls[0]], 1_000);

          const isAllowed =
            hosts.every(({ isPublic }) => isPublic) &&
            hosts.length <= 4 &&
            size <= MAX_BYTES &&
            actualType !== null;
          expect(mockStorage.putPublicObject).toHaveBeenCalledTimes(isAllowed ? 1 : 0);
          expect(mockRepositories.person.replaceAvatar).toHaveBeenCalledTimes(isAllowed ? 1 : 0);

          for (const [hop, asked] of requests.entries()) {
            expect(hosts[hop]?.isPublic === true || asked.length === 0).toBe(true);
          }

          for (const [id, { avatarUrl }] of mockRepositories.person.replaceAvatar.mock.calls) {
            const [key, stored, type] = mockStorage.putPublicObject.mock.calls[0] ?? [];
            expect(id).toBe(PERSON.id);
            expect(avatarUrl).toBe(`https://cdn.test/${String(key)}`);
            expect(key).toMatch(/^people\/person-1\/[\w-]+\.(?:jpg|png|webp)$/);

            if (size <= MAX_STORED_BYTES) {
              expect(stored).toHaveLength(size);
              expect(type).toBe(actualType);
            } else {
              expect(stored).toEqual(SHRUNK_IMAGE);
              expect(type).toBe("image/webp");
            }
          }
        },
      ),
    );
  });
});
