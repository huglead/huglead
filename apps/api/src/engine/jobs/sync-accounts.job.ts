import { listCampaignProducts } from "../campaign-product.js";
import type { EngineMessageOf } from "../messages.js";
import { dropRemovedAccounts, ownSearches } from "../profile/own-searches.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { subscribeProduct } from "../subscriptions.js";
import { wasStarted } from "../targeting/was-started.js";
import { runClaimed } from "./run-claimed.js";

async function matchSearches(productId: string, sources: SignalSources): Promise<void> {
  for (const product of await listCampaignProducts(productId)) {
    await dropRemovedAccounts(product);

    if (product.status === "ready" && (await wasStarted(product))) {
      for (const search of ownSearches(product)) {
        await subscribeProduct({ ...search, origin: "own", product }, new Date(), sources);
      }
    }
  }
}

export async function syncAccountsJob(
  message: EngineMessageOf<"accounts.sync">,
  sources: SignalSources = signalSources,
): Promise<void> {
  const { productId } = message;

  await runClaimed(`engine:sync-accounts:${productId}`, message, async () =>
    matchSearches(productId, sources),
  );
}
