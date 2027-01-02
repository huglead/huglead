import { type Prisma, prisma } from "@huglead/db";
import { randomUUID } from "node:crypto";
import type { SessionTestUser } from "./session-client.js";

export interface OrganizationRoster {
  admin: SessionTestUser;
  member: SessionTestUser;
  owner: SessionTestUser;
  organizationId: string;
}

const organizationIds: string[] = [];
const userIds: string[] = [];

export async function seedUser(): Promise<SessionTestUser> {
  const id = randomUUID();
  const user = { id, email: `${id}@example.com` };

  await prisma.user.create({ data: { ...user, name: "Roster User", emailVerified: true } });
  userIds.push(id);
  return user;
}

async function seedRoster(
  organizationId: string,
  access: Pick<Prisma.OrganizationCreateInput, "betaStartedAt" | "subscription">,
): Promise<OrganizationRoster> {
  const [owner, admin, member] = await Promise.all([seedUser(), seedUser(), seedUser()]);

  await prisma.organization.create({
    data: {
      id: organizationId,
      name: "Roster Organization",
      slug: `roster-${organizationId}`,
      members: {
        create: [
          { userId: owner.id, role: "owner" },
          { userId: admin.id, role: "admin" },
          { userId: member.id, role: "member" },
        ],
      },
      ...access,
    },
  });
  organizationIds.push(organizationId);
  return { admin, member, owner, organizationId };
}

export async function seedPaidOrganization(): Promise<OrganizationRoster> {
  const organizationId = randomUUID();
  const paddleSubscriptionId = `sub_${organizationId}`;

  return seedRoster(organizationId, {
    subscription: { create: { paddleSubscriptionId, plan: "organization", status: "active" } },
  });
}

export async function seedBetaOrganization(): Promise<OrganizationRoster> {
  return seedRoster(randomUUID(), { betaStartedAt: new Date() });
}

export async function endPlan({
  organizationId,
}: Pick<OrganizationRoster, "organizationId">): Promise<void> {
  await prisma.organizationSubscription.update({
    where: { organizationId },
    data: { status: "canceled" },
  });
}

export async function removeSeededOrganizations(): Promise<void> {
  await prisma.organization.deleteMany({ where: { id: { in: organizationIds.splice(0) } } });
  await prisma.contentAccount.deleteMany({ where: { organizationId: null } });
  await prisma.sendingAccount.deleteMany({ where: { organizationId: null } });
  await prisma.domain.deleteMany({ where: { organizationId: null } });
  await prisma.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
}
