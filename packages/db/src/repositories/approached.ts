import { LeadRelation } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import { NEVER_SENT } from "./never-sent.js";

export interface ApproachedLeadDelegate {
  updateMany(args: {
    where: Prisma.LeadWhereInput;
    data: Prisma.LeadUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export const approachedConnection = {
  OR: [
    { acceptedAt: { not: null } },
    { relation: { in: [LeadRelation.connected, LeadRelation.requested] } },
  ],
} satisfies Prisma.LeadConnectionWhereInput;

export const notApproached = {
  approachedAt: null,
  connections: { none: approachedConnection },
  conversation: { none: { state: { notIn: NEVER_SENT } } },
} satisfies Prisma.LeadWhereInput;

export async function keepApproaches(
  connections: Prisma.LeadConnectionWhereInput,
  { lead }: { lead: ApproachedLeadDelegate },
): Promise<void> {
  await lead.updateMany({
    where: {
      approachedAt: null,
      connections: { some: { AND: [connections, approachedConnection] } },
    },
    data: { approachedAt: new Date() },
  });
}
