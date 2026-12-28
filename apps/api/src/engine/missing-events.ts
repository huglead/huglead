import { BuyingEvent, type CampaignProduct, repositories } from "@huglead/db";
import { enqueueAll } from "./enqueue.js";
import type { EngineMessageOf } from "./messages.js";
import { eventsOf, missingEvents } from "./profile/buying-events.js";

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
    const events = await eventsToPlan(product);

    if (events.length > 0) {
      messages.push({ type: "events.plan", events, productId: product.id });
    }
  }

  await enqueueAll(messages);
}
