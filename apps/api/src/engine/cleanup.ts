import { type PersonPicture, repositories } from "@huglead/db";
import { reportError } from "../lib/error-reporting.js";
import { engineConstants } from "./constants.js";
import { deleteEveryPhoto } from "./person-photos.js";
import { profileHash, removePerson } from "./person.js";

const {
  cleanupBatchesPerRun,
  cleanupBatchSize,
  cleanupPeopleBatchSize,
  lowGradeRetentionMs,
  personRefreshMs,
  removalSweepMs,
  removalSweepPageSize,
} = engineConstants;

async function idWithoutPictures(person: PersonPicture): Promise<string[]> {
  try {
    await deleteEveryPhoto(person);
    return [person.id];
  } catch (err) {
    reportError(err, { extra: { personId: person.id, phase: "person_photo_delete" } });
    return [];
  }
}

function deletePeopleWithoutLead(updatedBefore: Date): () => Promise<number> {
  let after = "";

  return async () => {
    const people = await repositories.person.listWithoutLead({
      after,
      limit: cleanupPeopleBatchSize,
      updatedBefore,
    });
    const ids = await Promise.all(people.map(idWithoutPictures));
    await repositories.person.deleteWithoutLead(ids.flat(), updatedBefore);
    after = people.at(-1)?.id ?? after;

    return people.length;
  };
}

export async function deleteOldSignals(now: Date = new Date()): Promise<void> {
  const findingsBefore = new Date(now.getTime() - lowGradeRetentionMs);
  const peopleBefore = new Date(now.getTime() - personRefreshMs);
  let batchesLeft = cleanupBatchesPerRun;

  await repositories.competitorEmployee.deleteNotRefreshedSince(peopleBefore);
  await repositories.signalGrade.deleteEmployeeBatches(findingsBefore);

  for (const { batchSize, cleanBatch } of [
    {
      batchSize: cleanupBatchSize,
      cleanBatch: async () =>
        repositories.signal.deleteWithoutLead(findingsBefore, cleanupBatchSize),
    },
    {
      batchSize: cleanupBatchSize,
      cleanBatch: async () =>
        repositories.signalGrade.deleteWithoutLead(findingsBefore, cleanupBatchSize),
    },
    { batchSize: cleanupPeopleBatchSize, cleanBatch: deletePeopleWithoutLead(peopleBefore) },
  ]) {
    let cleaned: number = batchSize;

    while (cleaned === batchSize && batchesLeft > 0) {
      cleaned = await cleanBatch();
      batchesLeft -= 1;
    }
  }
}

export async function finishRemovals(now: Date = new Date()): Promise<void> {
  const removed = await repositories.removedPerson.listHashesSince(
    new Date(now.getTime() - removalSweepMs),
  );

  if (removed.size === 0) {
    return;
  }

  let after: string | undefined = "https://";

  while (after !== undefined) {
    const urls: string[] = await repositories.person.listStoredProfileUrls(
      after,
      removalSweepPageSize,
    );

    for (const url of urls.filter((stored) => removed.has(profileHash(stored)))) {
      await removePerson(url);
    }

    after = urls[removalSweepPageSize - 1];
  }
}
