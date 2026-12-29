import type { Prisma } from "@prisma/client";

const appConnectionSelect = {
  client: { select: { id: true, name: true } },
  createdAt: true,
} as const satisfies Prisma.OauthConsentSelect;

export type AppConnection = Prisma.OauthConsentGetPayload<{ select: typeof appConnectionSelect }>;

export interface OauthConsentDelegate {
  count(args: { where: Prisma.OauthConsentWhereInput }): Promise<number>;
  findMany<T extends Prisma.OauthConsentFindManyArgs>(
    args?: Prisma.SelectSubset<T, Prisma.OauthConsentFindManyArgs>,
  ): Promise<Array<Prisma.OauthConsentGetPayload<T>>>;
}

export interface OauthConsentRepositoryParams {
  oauthConsent: OauthConsentDelegate;
}

export class OauthConsentRepository {
  public constructor(private readonly prisma: OauthConsentRepositoryParams) {}

  public async existsFromBefore(
    userId: string,
    clientId: string,
    before: Date,
    tx: OauthConsentRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const count = await tx.oauthConsent.count({
      where: { userId, clientId, createdAt: { lt: before } },
    });

    return count > 0;
  }

  public async listAppsForUser(
    userId: string,
    tx: OauthConsentRepositoryParams = this.prisma,
  ): Promise<AppConnection[]> {
    return tx.oauthConsent.findMany({
      where: { userId },
      select: appConnectionSelect,
      distinct: ["clientId"],
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }
}
