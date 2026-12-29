import {
  BuyingEvent,
  type CampaignProduct,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { campaignIdsOf } from "./campaign-product.js";
import { enqueueAll } from "./enqueue.js";
import type { EngineMessageOf } from "./messages.js";
import { owedEvents } from "./owed-events.js";
import { eventsOf, missingEvents } from "./profile/buying-events.js";
import { liveOf } from "./profile/searches.js";
import { wasStarted } from "./targeting/was-started.js";

async function wasFundingStopped(
  { campaignId }: CampaignProduct,
  subscriptions: readonly ProductQueryWithQuery[],
): Promise<boolean> {
  return (
    subscriptions.some(({ query }) => eventsOf(query).includes(BuyingEvent.funding)) &&
    !(await owedEvents(campaignId)).includes(BuyingEvent.funding)
  );
}

async function eventsToPlan(product: CampaignProduct): Promise<BuyingEvent[]> {
  const subscriptions = await repositories.productQuery.listByCampaignId(product.campaignId);
  const missing = missingEvents(product, liveOf(subscriptions));

  return missing.includes(BuyingEvent.funding) && (await wasFundingStopped(product, subscriptions))
    ? missing.filter((event) => event !== BuyingEvent.funding)
    : missing;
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
