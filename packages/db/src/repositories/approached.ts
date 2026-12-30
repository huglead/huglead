import { LeadRelation } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import { NEVER_SENT } from "./never-sent.js";

export interface ApproachedLeadDelegate {
  updateMany(args: {
    where: Prisma.LeadWhereInput;
    data: Prisma.LeadUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

const approachedConnection = {
  OR: [
    { acceptedAt: { not: null } },
    { relation: { in: [LeadRelation.connected, LeadRelation.requested] } },
  ],
} satisfies Prisma.LeadConnectionWhereInput;

/**
 * A lead nobody wrote to, asked to connect or is connected with, neither with Huglead nor on LinkedIn
 * itself. All of these leave a lead at `ready`, so its status does not tell. Only such a lead may be
 * hidden.
 */
export const notApproached = {
  approachedAt: null,
  connections: { none: approachedConnection },
  conversation: { none: { state: { notIn: NEVER_SENT } } },
} satisfies Prisma.LeadWhereInput;

/** Notes on the leads what their connections say, before those are overwritten or deleted. */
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
