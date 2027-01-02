import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  DomainDto,
  DomainsDto,
  DomainSearchDto,
  DomainsOnDto,
  DomainState,
} from "@huglead/shared/dtos";
import type { DomainNameProblem } from "@huglead/shared/utils";
import { ApiError, type StatusMessages } from "./api-response";

export const DOMAINS_FAILED = "That didn't work. Try again.";

export const DOMAINS_ERROR_MESSAGES: StatusMessages = {
  [httpStatus.SERVICE_UNAVAILABLE]: "You can't buy a domain right now. Try again later.",
  [httpStatus.TOO_MANY_REQUESTS]: "Wait a minute, then try again.",
};

export const domainNameErrors: Readonly<Record<DomainNameProblem, string>> = {
  characters: "Use letters, numbers and hyphens.",
  ending: "Only .com domains work here.",
};

const ROW_STATUSES: Readonly<Record<DomainState, string | null>> = {
  checking: "We're checking this purchase.",
  lost: null,
  registering: "No mailbox",
  yours: "No mailbox",
};

export interface DomainsView {
  canBuy: boolean;
  screen: "check" | "domains" | "empty" | "website";
}

interface DomainRowView {
  status: string | null;
  title: string;
}

interface DomainChoices {
  freeName: string | null;
  names: readonly string[];
}

export function domainsView(
  { company, domains, purchase }: DomainsOnDto,
  hasAccess: boolean,
): DomainsView {
  const isHeld = domains.some(({ state }) => state !== "lost");
  const canBuy = hasAccess && purchase === "open" && !isHeld;

  if (canBuy && company === "no_website") {
    return { canBuy: false, screen: "website" };
  }

  if (canBuy && company === "waiting") {
    return { canBuy: false, screen: "check" };
  }

  return { canBuy, screen: domains.length > 0 ? "domains" : "empty" };
}

export function domainRowView({ name, state }: DomainDto): DomainRowView {
  return {
    status: ROW_STATUSES[state],
    title: state === "lost" ? `${name} couldn't be registered.` : name,
  };
}

export function takenDomain(name: string): string {
  return `${name} is taken.`;
}

export function domainChoices(
  suggestions: readonly string[],
  found: DomainSearchDto | undefined,
): DomainChoices {
  if (found === undefined) {
    return { freeName: null, names: suggestions };
  }

  const freeName = found.asked?.isFree === true ? found.asked.name : null;
  return {
    freeName,
    names: freeName === null ? found.suggestions : [freeName, ...found.suggestions],
  };
}

export function isDomainTaken(err: unknown): boolean {
  return err instanceof ApiError && err.message === errors.DOMAIN_TAKEN;
}

export function isDomainLimitReached(err: unknown): boolean {
  return err instanceof ApiError && err.message === errors.DOMAIN_LIMIT_REACHED;
}

export function domainsPollMs(domains: DomainsDto | undefined): number | false {
  const isWaiting =
    domains?.status === "on" &&
    (domains.company === "waiting" ||
      domains.domains.some(({ state }) => state === "checking" || state === "registering"));

  return isWaiting ? time.THIRTY_SECONDS : false;
}
