import type { Domain } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { claimOnce } from "../../lib/claims.js";
import { reportMessage, type ReportOptions } from "../../lib/error-reporting.js";

const REPORT_EVERY_MS = 6 * time.ONE_HOUR;

async function alarmOnce(
  key: string,
  message: string,
  extra?: ReportOptions["extra"],
): Promise<void> {
  if (await claimOnce(`domains:alarm:${key}`, REPORT_EVERY_MS)) {
    reportMessage(message, "error", { extra });
  }
}

export async function alarmDailyLimit(): Promise<void> {
  await alarmOnce("daily-limit", "The day's domain orders are used up: nobody can buy a domain");
}

export async function alarmRefusedOrder(status: number): Promise<void> {
  if (status === httpStatus.TOO_MANY_REQUESTS) {
    await alarmOnce("too-many", "InboxKit refused a domain order: it gets too many requests");
    return;
  }

  await alarmOnce(
    "refused",
    "InboxKit refused a domain order: add money to the wallet, or correct DOMAIN_REGISTRANT",
    { status },
  );
}

export function alarmStuckDomain({ id, name }: Pick<Domain, "id" | "name">): void {
  reportMessage("A domain order is stuck: InboxKit never showed the domain", "error", {
    extra: { domainId: id, name },
  });
}

export function alarmLostDomain({ id, name }: Pick<Domain, "id" | "name">): void {
  reportMessage("InboxKit lost a domain after the order", "error", {
    extra: { domainId: id, name },
  });
}
