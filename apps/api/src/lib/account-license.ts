import { prisma } from "@huglead/db";
import * as z from "zod";
import { LICENSE_PUBLIC_KEY } from "../constants/license.constant.js";
import { env } from "../env.js";
import { reportError } from "./error-reporting.js";
import { openSignedContent } from "./license-key.js";
import { once } from "./once.js";

const storedLicense = once(async () => {
  if (env.ACCOUNT_LICENSE_KEY === undefined) {
    return null;
  }

  try {
    const AccountLicenseSchema = z.object({
      version: z.literal(2),
      userId: z.string().min(1),
      host: z.literal(new URL(env.APP_URL).host),
      expiresOn: z.iso.date(),
    });
    const content = await openSignedContent(env.ACCOUNT_LICENSE_KEY, LICENSE_PUBLIC_KEY);
    return AccountLicenseSchema.parse(content);
  } catch {
    reportError(new Error("The key in ACCOUNT_LICENSE_KEY isn't valid, so the limits hold"));
    return null;
  }
});

async function licensedUserId(): Promise<string | null> {
  const license = await storedLicense();
  const today = new Date().toISOString().slice(0, 10);
  return license !== null && today <= license.expiresOn ? license.userId : null;
}

export async function unlessLicensedAccount<Limit>(
  organizationId: string,
  limit: Promise<Limit | null>,
): Promise<Limit | null> {
  const [current, userId] = await Promise.all([limit, licensedUserId()]);

  if (current === null || userId === null) {
    return current;
  }

  const created = await prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM "organization" WHERE "id" = ${organizationId} AND "createdByUserId" = ${userId}
  `;
  return created.length > 0 ? null : current;
}

export async function restartLicensedAccount(): Promise<string[]> {
  try {
    const userId = await licensedUserId();

    if (userId === null) {
      return [];
    }

    const restarted = await prisma.$queryRaw`
      UPDATE "organization" SET "leadLimitReachedAt" = NULL
      WHERE "createdByUserId" = ${userId} AND "leadLimitReachedAt" IS NOT NULL RETURNING "id"
    `;
    const IdRowsSchema = z.array(z.object({ id: z.string() }));
    return IdRowsSchema.parse(restarted).map(({ id }) => id);
  } catch (err) {
    reportError(err);
    return [];
  }
}
