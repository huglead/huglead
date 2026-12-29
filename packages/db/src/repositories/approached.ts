import { LeadRelation } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import { NEVER_SENT } from "./never-sent.js";

/**
 * A lead nobody wrote to or asked to connect, neither with Huglead nor on LinkedIn itself. Both leave
 * a lead at `ready`, so its status does not tell. Only such a lead may be hidden.
 */
export const notApproached = {
  connections: {
    none: { OR: [{ acceptedAt: { not: null } }, { relation: LeadRelation.requested }] },
  },
  conversation: { none: { state: { notIn: NEVER_SENT } } },
} satisfies Prisma.LeadWhereInput;
