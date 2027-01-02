import { type Domain, DomainStatus, type OrganizationRole, repositories } from "@huglead/db";
import { type ErrorCode, errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  DomainDto,
  DomainPurchase,
  DomainSearchDto,
  DomainsOnDto,
  DomainState,
} from "@huglead/shared/dtos";
import { HTTPException } from "hono/http-exception";
import { alarmDailyLimit, alarmRefusedOrder } from "../engine/domains/alarms.js";
import { type Company, readCompany, tellAboutCheck } from "../engine/domains/company-check.js";
import { suggestDomains } from "../engine/domains/suggestions.js";
import {
  canBuyDomain,
  type DomainOrder,
  InboxkitError,
  registerDomain,
} from "../engine/vendors/inboxkit.js";
import { runInBackground } from "../lib/background.js";
import { type ClaimedPlaces, claimPlaces, releasePlaces } from "../lib/claim-places.js";
import { reportError } from "../lib/error-reporting.js";
import { mayDo } from "./organization-actions.js";

const DAILY_ORDERS = { count: 10, key: "domains:orders", lifetimeMs: time.ONE_DAY };

const REFUSALS: ReadonlySet<number> = new Set([
  httpStatus.BAD_REQUEST,
  httpStatus.PAYMENT_REQUIRED,
  httpStatus.CONFLICT,
  httpStatus.TOO_MANY_REQUESTS,
]);

const STATES: Readonly<Record<DomainStatus, DomainState>> = {
  active: "yours",
  failed: "lost",
  ordering: "checking",
  registering: "registering",
  stuck: "checking",
};

interface DomainMember {
  organizationId: string;
  userId: string;
}

export interface DomainViewer extends DomainMember {
  viewerRole: OrganizationRole;
}

interface DomainSearch extends DomainMember {
  name: string | undefined;
}

interface NewOrder extends DomainMember {
  name: string;
}

interface PlacedOrder extends DomainOrder {
  id: string;
  places: ClaimedPlaces;
}

function conflict(code: ErrorCode): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message: code });
}

function unavailable(cause?: unknown): HTTPException {
  return new HTTPException(httpStatus.SERVICE_UNAVAILABLE, {
    message: errors.SERVICE_UNAVAILABLE,
    cause,
  });
}

function toDomainDto({ id, name, status }: Domain): DomainDto {
  return { id, name, state: STATES[status] };
}

function shownDomains(newestFirst: readonly Domain[]): Domain[] {
  const kept = newestFirst.filter(({ status }) => status !== DomainStatus.failed);
  return kept.length > 0 ? kept : newestFirst.slice(0, 1);
}

async function orUnavailable<T>(ask: Promise<T>): Promise<T> {
  try {
    return await ask;
  } catch (err) {
    throw unavailable(err);
  }
}

function purchaseOf(viewerRole: OrganizationRole, hasPlace: boolean): DomainPurchase {
  if (!mayDo("buyDomain", viewerRole)) {
    return "admins_only";
  }

  return hasPlace ? "open" : "used";
}

async function requireCheckedCompany(member: DomainMember): Promise<Company> {
  const company = await readCompany(member);

  if (company?.standing !== "passed") {
    throw new HTTPException(httpStatus.FORBIDDEN, { message: errors.COMPANY_CHECK_NEEDED });
  }

  return company;
}

async function hasDomain({ organizationId, userId }: DomainMember): Promise<boolean> {
  const [domains, hasPlace] = await Promise.all([
    repositories.domain.listOfOrganization(organizationId),
    repositories.domain.hasPlace(userId),
  ]);

  return !hasPlace || domains.some(({ status }) => status !== DomainStatus.failed);
}

async function lookUp(name: string): Promise<DomainSearchDto["asked"]> {
  return { isFree: await canBuyDomain(name), name };
}

async function placeOrder({ id, places, ...order }: PlacedOrder): Promise<DomainState> {
  try {
    const inboxkitId = await registerDomain(order);
    await repositories.domain.moveOn(
      { id, status: DomainStatus.ordering },
      { inboxkitId, status: DomainStatus.registering },
    );

    return STATES.registering;
  } catch (err) {
    const status = err instanceof InboxkitError ? err.status : null;

    if (status === null || !REFUSALS.has(status)) {
      reportError(err, { extra: { domainId: id, phase: "domain_order" } });
      return STATES.ordering;
    }

    await repositories.domain.dropRefused(id);
    await releasePlaces(places);

    if (status === httpStatus.CONFLICT) {
      throw conflict(errors.DOMAIN_TAKEN);
    }

    await alarmRefusedOrder(status);
    throw unavailable(err);
  }
}

export class DomainService {
  public async read({
    viewerRole,
    ...member
  }: DomainViewer): Promise<Omit<DomainsOnDto, "status">> {
    const [company, domains, hasPlace] = await Promise.all([
      readCompany(member),
      repositories.domain.listOfOrganization(member.organizationId),
      repositories.domain.hasPlace(member.userId),
    ]);

    return {
      company: company?.standing ?? "no_website",
      domains: shownDomains(domains).map(toDomainDto),
      purchase: purchaseOf(viewerRole, hasPlace),
      site: company?.site ?? null,
    };
  }

  public async requestCheck(member: DomainMember): Promise<void> {
    const company = await readCompany(member);

    if (company === null) {
      throw conflict(errors.CONFLICT);
    }

    if (company.standing !== "unchecked") {
      return;
    }

    const check = { ...member, requestedAt: new Date(), website: company.website };

    if (await repositories.companyCheck.request(check)) {
      runInBackground(tellAboutCheck({ ...check, passedAt: null }), {
        organizationId: member.organizationId,
        phase: "company_check_email",
      });
    }
  }

  public async search({ name, ...member }: DomainSearch): Promise<DomainSearchDto> {
    const { site } = await requireCheckedCompany(member);
    const [asked, suggestions] = await orUnavailable(
      Promise.all([name === undefined ? null : lookUp(name), suggestDomains(site, name)]),
    );

    return { asked, suggestions };
  }

  public async buy({ name, ...member }: NewOrder): Promise<DomainDto> {
    const { website } = await requireCheckedCompany(member);

    if (await hasDomain(member)) {
      throw conflict(errors.DOMAIN_LIMIT_REACHED);
    }

    if (!(await orUnavailable(canBuyDomain(name)))) {
      throw conflict(errors.DOMAIN_TAKEN);
    }

    const places = await claimPlaces([DAILY_ORDERS], { id: member.organizationId });

    if (places === null) {
      await alarmDailyLimit();
      throw unavailable();
    }

    const at = new Date();
    const id = await repositories.domain.takePlace({ ...member, name }, at);

    if (id === null || !(await repositories.domain.claimOrder(id, at))) {
      await releasePlaces(places);
      throw conflict((await hasDomain(member)) ? errors.DOMAIN_LIMIT_REACHED : errors.DOMAIN_TAKEN);
    }

    return { id, name, state: await placeOrder({ forwardingUrl: website, id, name, places }) };
  }
}
