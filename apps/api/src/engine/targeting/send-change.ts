import { settledValue } from "@huglead/async-utils";
import { type CampaignProduct, isOnboarding, type Product, productOfCampaign } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { campaignIdsOf, otherCampaignsOf, updateCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { Targeting } from "../messages.js";
import { wantedCompetitorSearches } from "../profile/searches.js";
import { reportFailure } from "../report-failure.js";
import { rememberMissed } from "./missed-changes.js";
import { isPlanOutdated } from "./plan-inputs.js";
import {
  customerDebt,
  endReplanSession,
  findCustomerDebt,
  oweCustomer,
  rememberPlannedFor,
  settleCustomer,
  startReplanSession,
} from "./replan-claims.js";
import { rememberFollowed, startWaiting } from "./settle-targeting.js";
import { startsWork, targetingOf, workFor } from "./targeting-change.js";
import { wasStarted } from "./was-started.js";

interface CampaignChange {
  after: CampaignProduct;
  before: CampaignProduct;
}

const REPLAN_DELAY_SECONDS = engineConstants.searchReplans.sessionMs / time.ONE_SECOND;

async function forAllTogether<T>(
  items: readonly T[],
  run: (item: T) => Promise<void>,
): Promise<void> {
  const results = await Promise.allSettled(items.map(async (item) => run(item)));

  for (const result of results) {
    settledValue(result);
  }
}

async function noteOwedCustomer(
  { after, before }: CampaignChange,
  changedAt: string,
  debtBefore: string | null,
): Promise<void> {
  const { description, icp, id: productId, offer } = after;

  if (offer !== before.offer) {
    await settleCustomer(productId);
  } else if (description !== null && description !== before.description) {
    await oweCustomer(productId, customerDebt(changedAt, before.icp));
  } else if (debtBefore !== null && icp !== before.icp) {
    await oweCustomer(productId, customerDebt(changedAt));
  }
}

async function startReplan({ after, before }: CampaignChange, changedAt: string): Promise<void> {
  if (!(await wasStarted(after))) {
    return;
  }

  if (after.status === "paused") {
    await rememberPlannedFor(before);
    return;
  }

  const replan = { type: "searches.replan", ...campaignIdsOf(after), changedAt } as const;

  if (await startReplanSession(replan, before)) {
    await enqueue(replan, { delaySeconds: REPLAN_DELAY_SECONDS });
  }
}

async function giveUpReplans(
  { after: { id: productId }, before: { icp } }: CampaignChange,
  outdated: readonly CampaignChange[],
  changedAt: string,
  debtBefore: string | null,
): Promise<void> {
  await reportFailure(
    "engine_replan_release",
    async () => {
      for (const { after } of outdated) {
        await endReplanSession(after.campaignId, changedAt);
      }

      await settleCustomer(productId, customerDebt(changedAt, icp));

      if (debtBefore !== null) {
        await oweCustomer(productId, debtBefore);
      }
    },
    { productId },
  );
}

type ChangeMarks = Pick<Product, "updatedAt" | "version">;

function isUnchanged(before: ChangeMarks, after: ChangeMarks): boolean {
  return (
    before.version === after.version && before.updatedAt.getTime() === after.updatedAt.getTime()
  );
}

async function takeBack(before: CampaignProduct, after: CampaignProduct): Promise<void> {
  const { campaign, product } = before.rows;
  const { competitors, description, offer, status } = product;
  const {
    exclusions,
    icp,
    keywords,
    painPoints,
    targetCompanySizes,
    targetCompanyTypes,
    targetIndustries,
    targetLocations,
    targetTitles,
    trackedEvents,
  } = campaign;

  await updateCampaignProduct(after, {
    ...(isUnchanged(product, after.rows.product)
      ? {}
      : { competitors, description, offer, status }),
    ...(isUnchanged(campaign, after.rows.campaign)
      ? {}
      : {
          exclusions,
          icp,
          keywords,
          painPoints,
          targetCompanySizes,
          targetCompanyTypes,
          targetIndustries,
          targetLocations,
          targetTitles,
          trackedEvents,
        }),
  });
}

async function changesOfOthers({ after, before }: CampaignChange): Promise<CampaignChange[]> {
  if (isUnchanged(before.rows.product, after.rows.product)) {
    return [];
  }

  return (await otherCampaignsOf(after)).map((other) => ({
    after: other,
    before: productOfCampaign(before.rows.product, other.rows.campaign),
  }));
}

async function sendReplans(
  saved: CampaignChange,
  others: readonly CampaignChange[],
): Promise<void> {
  const { id: productId, rows, updatedAt } = saved.after;
  const outdated = [saved, ...others].filter(({ after, before }) => isPlanOutdated(before, after));

  if (rows.product.status !== "ready" || outdated.length === 0) {
    return;
  }

  const changedAt = updatedAt.toISOString();
  const debtBefore = await findCustomerDebt(productId);

  try {
    await noteOwedCustomer(saved, changedAt, debtBefore);

    await forAllTogether(outdated, async (change) => startReplan(change, changedAt));
  } catch (err) {
    await giveUpReplans(saved, outdated, changedAt, debtBefore);
    throw err;
  }
}

async function rememberMissedEdit(before: CampaignProduct, after: Targeting): Promise<void> {
  const [change] = workFor({
    after,
    before,
    ...campaignIdsOf(before),
    changedAt: new Date().toISOString(),
    live: wantedCompetitorSearches(before.competitors),
  });

  if (change?.type === "targeting.apply") {
    await rememberMissed(change);
  }
}

async function waitIfChanged(before: CampaignProduct, after: Targeting): Promise<void> {
  if (!startsWork(before, after)) {
    return;
  }

  if (!(await wasStarted(before))) {
    await rememberMissedEdit(before, after);
    return;
  }

  if (before.rows.campaign.status === "paused") {
    await rememberFollowed(before);
  } else {
    await startWaiting(before);
  }
}

export async function startWaitingKeywords(product: CampaignProduct): Promise<void> {
  if (product.keywords.length === 0 || !(await wasStarted(product))) {
    return;
  }

  const ids = campaignIdsOf(product);

  await reportFailure(
    "engine_waiting_keywords",
    async () =>
      enqueue({
        type: "targeting.apply",
        ...ids,
        changedAt: new Date().toISOString(),
        addedCompetitors: [],
        addedKeywords: [],
        haveTargetsChanged: false,
        removedCompetitors: [],
        removedKeywords: [],
      }),
    { ...ids },
  );
}

export async function holdOtherCampaigns(
  product: CampaignProduct,
  { competitors }: Partial<Targeting>,
): Promise<void> {
  if (competitors === undefined) {
    return;
  }

  await forAllTogether(await otherCampaignsOf(product), async (other) =>
    waitIfChanged(other, targetingOf(other, { competitors })),
  );
}

export async function holdTargetingChange(
  product: CampaignProduct,
  changes: Partial<Targeting>,
): Promise<void> {
  if (!isOnboarding(product)) {
    await waitIfChanged(product, targetingOf(product, changes));
    await holdOtherCampaigns(product, changes);
  }
}

export async function sendTargetingChange(
  before: CampaignProduct,
  after: CampaignProduct,
): Promise<void> {
  if (isOnboarding(before)) {
    return;
  }

  try {
    const others = await changesOfOthers({ after, before });

    await forAllTogether([{ after, before }, ...others], async (change) =>
      waitIfChanged(change.before, change.after),
    );
    await sendReplans({ after, before }, others);
  } catch (err) {
    await takeBack(before, after);
    throw err;
  }
}
