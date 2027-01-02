import { type Domain, DomainStatus, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { forEachRow } from "../each-row.js";
import { reportFailure } from "../report-failure.js";
import {
  type InboxkitDomain,
  type InboxkitDomainState,
  isInboxkitSetUp,
  listDomains,
} from "../vendors/inboxkit.js";
import { alarmLostDomain, alarmStuckDomain } from "./alarms.js";

const ORDER_MAY_RUN_MS = time.ONE_MINUTE;
const UNCLAIMED_AFTER_MS = time.TEN_MINUTES;
const STUCK_AFTER_MS = time.ONE_HOUR;

const STATUSES: Readonly<Record<InboxkitDomainState, DomainStatus>> = {
  active: DomainStatus.active,
  lost: DomainStatus.failed,
  registering: DomainStatus.registering,
  unknown: DomainStatus.registering,
  unpaid: DomainStatus.registering,
};

async function isOfAnother(domain: Domain, { id }: InboxkitDomain): Promise<boolean> {
  const owner = await repositories.domain.findByInboxkitId(id);
  return owner !== null && owner.id !== domain.id;
}

async function findByName(domain: Domain): Promise<InboxkitDomain | null> {
  const paid = (await listDomains({ name: domain.name })).filter(({ state }) => state !== "unpaid");
  const kept = paid.filter(({ state }) => state !== "lost");
  const lost = paid.filter(({ state }) => state === "lost");

  for (const found of [...kept, ...lost]) {
    if (!(await isOfAnother(domain, found))) {
      return found;
    }
  }

  return null;
}

async function findAtVendor(domain: Domain): Promise<InboxkitDomain | null> {
  if (domain.inboxkitId === null) {
    return findByName(domain);
  }

  const [found] = await listDomains({ id: domain.inboxkitId });
  return found ?? null;
}

async function checkOrder(domain: Domain, now: Date): Promise<void> {
  const found = await findAtVendor(domain);

  if (found !== null) {
    const status = STATUSES[found.state];
    const hasMoved = await repositories.domain.moveOn(domain, { inboxkitId: found.id, status });

    if (hasMoved && status === DomainStatus.failed) {
      alarmLostDomain(domain);
    }

    return;
  }

  const isOverdue =
    domain.orderedAt !== null && domain.orderedAt.getTime() <= now.getTime() - STUCK_AFTER_MS;

  if (domain.status === DomainStatus.ordering && isOverdue) {
    const hasMoved = await repositories.domain.moveOn(domain, { status: DomainStatus.stuck });

    if (hasMoved) {
      alarmStuckDomain(domain);
    }
  }
}

export async function checkDomainOrders(now: Date = new Date()): Promise<void> {
  if (!isInboxkitSetUp()) {
    return;
  }

  await repositories.domain.dropUnclaimed(new Date(now.getTime() - UNCLAIMED_AFTER_MS));
  await forEachRow(
    async (page) =>
      repositories.domain.listOrders({
        ...page,
        orderedBefore: new Date(now.getTime() - ORDER_MAY_RUN_MS),
      }),
    async (domain) =>
      reportFailure("domain_order_check", () => checkOrder(domain, now), { domainId: domain.id }),
  );
}
