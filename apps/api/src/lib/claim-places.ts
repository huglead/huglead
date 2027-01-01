import { randomUUID } from "node:crypto";
import { claimOnce, readClaim, releaseClaim } from "./claims.js";

export interface PlaceLimit {
  count: number;
  key: string;
  lifetimeMs: number;
}

interface PlaceHolder {
  id: string;
  reuseAfterMs?: number;
}

interface Place {
  claim: string | null;
  key: string;
}

export interface ClaimedPlaces {
  keys: string[];
  value: string;
}

export const NO_PLACES: ClaimedPlaces = { keys: [], value: "" };

const SEPARATOR = "|";

function placeKeys({ count, key }: PlaceLimit): string[] {
  return Array.from({ length: count }, (_, place) => `${key}:${String(place + 1)}`);
}

function claimedAtBy(claim: string | null, id: string): number | null {
  const [holderId, claimedAt] = claim?.split(SEPARATOR) ?? [];
  return holderId === id ? Number(claimedAt) : null;
}

function holdsAlready(claim: string | null, { id, reuseAfterMs }: PlaceHolder): boolean {
  if (reuseAfterMs === undefined) {
    return false;
  }

  const since = claimedAtBy(claim, id);
  return since !== null && since <= Date.now() - reuseAfterMs;
}

async function readPlaces(limit: PlaceLimit): Promise<Place[]> {
  return Promise.all(placeKeys(limit).map(async (key) => ({ claim: await readClaim(key), key })));
}

export async function tookPlaceAfter(limit: PlaceLimit, id: string, after: Date): Promise<boolean> {
  return (await readPlaces(limit)).some(({ claim }) => {
    const claimedAt = claimedAtBy(claim, id);
    return claimedAt !== null && claimedAt > after.getTime();
  });
}

export async function placeFreesAt(limit: PlaceLimit): Promise<Date> {
  const places = await readPlaces(limit);
  const frees = places.map(({ claim }) =>
    claim === null ? Date.now() : Number(claim.split(SEPARATOR)[1]) + limit.lifetimeMs,
  );

  return new Date(Math.min(...frees));
}

async function claimPlace(
  limit: PlaceLimit,
  holder: PlaceHolder,
  { keys, value }: ClaimedPlaces,
): Promise<boolean> {
  const places = await readPlaces(limit);

  if (places.some(({ claim }) => holdsAlready(claim, holder))) {
    return true;
  }

  for (const { key } of places.filter(({ claim }) => claim === null)) {
    keys.push(key);

    if (await claimOnce(key, limit.lifetimeMs, value)) {
      return true;
    }

    keys.pop();
  }

  return false;
}

export async function releasePlaces({ keys, value }: ClaimedPlaces): Promise<void> {
  await Promise.all(keys.map((key) => releaseClaim(key, value)));
}

export async function releasePlacesOf(limit: PlaceLimit, id: string): Promise<void> {
  const places = await readPlaces(limit);

  await Promise.all(
    places.map(async ({ claim, key }) => {
      if (claim !== null && claimedAtBy(claim, id) !== null) {
        await releaseClaim(key, claim);
      }
    }),
  );
}

export async function claimPlaces(
  limits: readonly PlaceLimit[],
  holder: PlaceHolder,
): Promise<ClaimedPlaces | null> {
  const value = [holder.id, Date.now(), randomUUID()].join(SEPARATOR);
  const claimed: ClaimedPlaces = { keys: [], value };

  try {
    for (const limit of limits) {
      if (!(await claimPlace(limit, holder, claimed))) {
        await releasePlaces(claimed);
        return null;
      }
    }
  } catch (err) {
    await releasePlaces(claimed);
    throw err;
  }

  return claimed;
}
