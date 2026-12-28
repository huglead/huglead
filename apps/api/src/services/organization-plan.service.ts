import type { OrganizationAccessProjection, OrganizationSubscription, Prisma } from "@huglead/db";
import { repositories } from "@huglead/db";
import {
  accessibleSubscriptionStatuses,
  errors,
  httpStatus,
  launchStage,
} from "@huglead/shared/constants";
import type { OrganizationAccessStateDto, OrganizationPlanViewInput } from "@huglead/shared/dtos";
import { HTTPException } from "hono/http-exception";

export interface OrganizationAccessFacts {
  betaStartedAt: Date | null;
  subscription: Pick<OrganizationSubscription, "status"> | null;
}

const ACCESSIBLE_SUBSCRIPTION_STATUSES: ReadonlySet<OrganizationSubscription["status"]> = new Set<
  OrganizationSubscription["status"]
>(accessibleSubscriptionStatuses);

function toAccessState({
  betaStartedAt,
  subscription,
}: OrganizationAccessFacts): OrganizationAccessStateDto {
  const hasStartedBeta = launchStage === "beta" && betaStartedAt !== null;
  const isSubscribed =
    subscription !== null && ACCESSIBLE_SUBSCRIPTION_STATUSES.has(subscription.status);

  return hasStartedBeta || isSubscribed ? "normal" : "restricted";
}

export function organizationNeedsOnboarding(organization: OrganizationAccessFacts): boolean {
  return launchStage === "beta"
    ? toAccessState(organization) === "restricted"
    : organization.subscription === null;
}

async function findAccessFacts(organizationId: string, tx?: Prisma.TransactionClient) {
  const [organization, subscription] = await Promise.all([
    repositories.organization.findById(organizationId, tx),
    repositories.organizationSubscription.findByOrganizationId(organizationId, tx),
  ]);

  return { betaStartedAt: organization?.betaStartedAt ?? null, subscription };
}

export class OrganizationAccessRestrictedError extends HTTPException {
  public constructor(public readonly organizationId: string) {
    super(httpStatus.PAYMENT_REQUIRED, { message: errors.ORGANIZATION_ACCESS_RESTRICTED });
  }
}

export class OrganizationPlanService {
  public resolveAccessState(access: OrganizationAccessFacts): OrganizationAccessStateDto {
    return toAccessState(access);
  }

  public async getPlanView(organizationId: string): Promise<OrganizationPlanViewInput> {
    const access = await findAccessFacts(organizationId);
    const { subscription } = access;

    return {
      accessState: toAccessState(access),
      status: subscription?.status ?? null,
      currentPeriodStart: subscription?.currentPeriodStart ?? null,
      currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
      cancelsAt: subscription?.pendingCancel === true ? subscription.pendingEffectiveAt : null,
    };
  }

  public async assertOrganizationAccessible(
    organizationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (toAccessState(await findAccessFacts(organizationId, tx)) === "restricted") {
      throw new OrganizationAccessRestrictedError(organizationId);
    }
  }

  public async needsOnboarding(organizationId: string): Promise<boolean> {
    return organizationNeedsOnboarding(await findAccessFacts(organizationId));
  }

  public assertAccessible(
    access: OrganizationAccessProjection | null,
  ): asserts access is OrganizationAccessProjection {
    if (access === null) {
      throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
    }

    if (this.resolveAccessState(access) === "restricted") {
      throw new OrganizationAccessRestrictedError(access.id);
    }
  }
}

export const organizationPlanService: OrganizationPlanService = new OrganizationPlanService();
