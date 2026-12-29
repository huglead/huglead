import { repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { httpRequest } from "../../constants/http-request.constant.js";
import { env } from "../../env.js";
import { claimOnce } from "../../lib/claims.js";
import { reportMessage } from "../../lib/error-reporting.js";
import { reportFailure } from "../report-failure.js";
import { EVENTS_KEPT_MS } from "../vendors/unipile-webhook.js";
import {
  type EventToReplay,
  findWebhookEndpoint,
  isUnipileSetUp,
  listFailedEvents,
  replayEvent,
} from "../vendors/unipile.js";

const EVENTS_PER_RUN = 100;
const EVENTS_AT_ONCE = 10;

async function askAgain(event: EventToReplay): Promise<boolean> {
  const { eventId } = event;

  if (!(await claimOnce(`unipile-replay:${eventId}`, time.ONE_HOUR))) {
    return false;
  }

  await reportFailure("unipile_replay", async () => replayEvent(event), { eventId });
  return true;
}

export async function askForMissedEvents(now: Date = new Date()): Promise<void> {
  if (!isUnipileSetUp() || !(await repositories.sendingAccount.hasAny())) {
    return;
  }

  const ourUrl = new URL(httpRequest.UNIPILE_WEBHOOK_PATH, env.BASE_URL).href;
  const endpointId = await findWebhookEndpoint(ourUrl);

  if (endpointId === null) {
    if (await claimOnce("unipile-endpoint-missing", time.ONE_DAY)) {
      reportMessage("Unipile has no enabled webhook endpoint for Huglead", "error");
    }

    return;
  }

  const eventIds = await listFailedEvents(endpointId, new Date(now.getTime() - EVENTS_KEPT_MS));
  let left = EVENTS_PER_RUN;

  while (left > 0 && eventIds.length > 0) {
    const asked = await Promise.all(
      eventIds
        .splice(0, Math.min(left, EVENTS_AT_ONCE))
        .map(async (eventId) => askAgain({ endpointId, eventId })),
    );
    left -= asked.filter(Boolean).length;
  }
}
