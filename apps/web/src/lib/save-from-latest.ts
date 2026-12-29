import { httpStatus } from "@huglead/shared/constants";
import { ApiError } from "./api-response";

const MOST_TRIES = 4;

export type ChangesFrom<Stored, Changes> = (latest: Stored) => Changes | null;

interface SaveFromLatestOptions<Stored, Changes> {
  changesFrom: ChangesFrom<Stored, Changes>;
  readLatest: () => Promise<Stored>;
  send: (changes: Changes, version: number) => Promise<Stored>;
}

function isOutdated(err: unknown): boolean {
  return err instanceof ApiError && err.status === httpStatus.PRECONDITION_FAILED;
}

export async function saveFromLatest<Stored extends { version: number }, Changes>(
  { changesFrom, readLatest, send }: Readonly<SaveFromLatestOptions<Stored, Changes>>,
  triesLeft = MOST_TRIES,
): Promise<Stored> {
  const latest = await readLatest();
  const changes = changesFrom(latest);

  if (changes === null) {
    return latest;
  }

  try {
    return await send(changes, latest.version);
  } catch (err) {
    if (triesLeft > 1 && isOutdated(err)) {
      const readAgain = () => readLatest().catch(() => Promise.reject(err));
      return saveFromLatest({ changesFrom, readLatest: readAgain, send }, triesLeft - 1);
    }

    throw err;
  }
}
