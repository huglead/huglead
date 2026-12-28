import { BuyingEvent, type CampaignProduct, repositories } from "@huglead/db";
import { campaignIdsOf } from "./campaign-product.js";
import { enqueueAll } from "./enqueue.js";
import type { EngineMessageOf } from "./messages.js";
import { eventsOf, missingEvents } from "./profile/buying-events.js";
import { wasStarted } from "./targeting/was-started.js";

async function eventsToPlan(product: CampaignProduct): Promise<BuyingEvent[]> {
  const subscriptions = await repositories.productQuery.listByCampaignId(product.campaignId);

  return missingEvents(
    product,
    subscriptions.filter(
      ({ droppedAt, query }) => droppedAt === null || eventsOf(query).includes(BuyingEvent.funding),
    ),
  );
}

export async function planMissingEvents(): Promise<void> {
  const messages: EngineMessageOf<"events.plan">[] = [];

  for (const product of await repositories.campaign.listPayingWithChosenEvents()) {
    const events = (await wasStarted(product)) ? await eventsToPlan(product) : [];

    if (events.length > 0) {
      messages.push({ type: "events.plan", ...campaignIdsOf(product), events });
    }
  }

  await enqueueAll(messages);
}
