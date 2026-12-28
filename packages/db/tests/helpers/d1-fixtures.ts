import type { OwnAccounts } from "@huglead/storage-values";
import type {
  Lead,
  Organization,
  OrganizationSubscription,
  Person,
  Prisma,
  PrismaClient,
  Signal,
  SignalQuery,
  User,
} from "@prisma/client";
import { columnsOfCampaign } from "../../src/repositories/product.repository.js";

type SeedRow<Input, Key extends keyof Input> = Partial<Input> & Required<Pick<Input, Key>>;

export function pick<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];

  if (item === undefined) {
    throw new Error("pick needs a non-empty list");
  }

  return item;
}

function userInput(
  id: string,
  data: Partial<Prisma.UserCreateManyInput>,
): Prisma.UserCreateManyInput {
  return { id, name: id, email: `${id}@example.com`, ...data };
}

export async function seedUser(
  client: PrismaClient,
  id: string,
  data: Partial<Prisma.UserUncheckedCreateInput> = {},
): Promise<User> {
  return client.user.create({ data: userInput(id, data) });
}

export async function seedUsers(
  client: PrismaClient,
  rows: readonly SeedRow<Prisma.UserCreateManyInput, "id">[],
): Promise<void> {
  await client.user.createMany({ data: rows.map((row) => userInput(row.id, row)) });
}

function organizationInput(id: string) {
  return { id, name: id, slug: id.replaceAll("_", "-") };
}

export async function seedOrganization(
  client: PrismaClient,
  id: string,
  data: Partial<Prisma.OrganizationUncheckedCreateInput> = {},
): Promise<Organization> {
  return client.organization.create({ data: { ...organizationInput(id), ...data } });
}

export async function seedOrganizations(
  client: PrismaClient,
  rows: readonly SeedRow<Prisma.OrganizationCreateManyInput, "id">[],
): Promise<void> {
  await client.organization.createMany({
    data: rows.map((row) => ({ ...organizationInput(row.id), ...row })),
  });
}

export async function seedSubscription(
  client: PrismaClient,
  organizationId: string,
  data: Partial<Prisma.OrganizationSubscriptionUncheckedCreateInput> = {},
): Promise<OrganizationSubscription> {
  return client.organizationSubscription.create({
    data: {
      organizationId,
      plan: "solo",
      status: "active",
      paddleSubscriptionId: `sub_${organizationId}`,
      ...data,
    },
  });
}

export async function seedMember(
  client: PrismaClient,
  organizationId: string,
  userId: string,
  role: "owner" | "admin" | "member" = "member",
): Promise<void> {
  await client.organizationMember.create({ data: { organizationId, userId, role } });
}

export const NO_ACCOUNTS: OwnAccounts = {
  companyLinkedinUrl: null,
  companyXHandle: null,
  personalLinkedinUrl: null,
  personalXHandle: null,
  confirmed: [],
};

function productInput(id: string, organizationId: string) {
  return {
    id,
    organizationId,
    url: `https://${id.replaceAll("_", "-")}.example`,
    name: id,
    competitors: [],
    painPoints: [],
    exclusions: [],
    ownAccounts: NO_ACCOUNTS,
  };
}

export async function seedProduct(
  client: PrismaClient,
  id: string,
  organizationId: string,
  data: Partial<Prisma.ProductUncheckedCreateInput> = {},
): Promise<Prisma.ProductGetPayload<{ omit: typeof columnsOfCampaign }>> {
  return client.product.create({
    omit: columnsOfCampaign,
    data: { ...productInput(id, organizationId), ...data },
  });
}

export async function seedProducts(
  client: PrismaClient,
  rows: readonly SeedRow<Prisma.ProductCreateManyInput, "id" | "organizationId">[],
): Promise<void> {
  await client.product.createMany({
    data: rows.map((row) => ({ ...productInput(row.id, row.organizationId), ...row })),
  });
}

function queryInput(id: string) {
  return {
    id,
    fingerprint: `reddit:asking:${id}`,
    source: "reddit",
    kind: "asking",
    spec: { type: "phrase", phrase: id },
    intervalMinutes: 180,
    nextRunAt: new Date("2026-06-01T00:00:00.000Z"),
  } satisfies Prisma.SignalQueryCreateManyInput;
}

export async function seedQuery(
  client: PrismaClient,
  id: string,
  data: Partial<Prisma.SignalQueryUncheckedCreateInput> = {},
): Promise<SignalQuery> {
  return client.signalQuery.create({ data: { ...queryInput(id), ...data } });
}

export async function seedQueries(client: PrismaClient, ids: readonly string[]): Promise<void> {
  await client.signalQuery.createMany({ data: ids.map(queryInput) });
}

export async function seedSignal(
  client: PrismaClient,
  id: string,
  data: Partial<Prisma.SignalUncheckedCreateInput> = {},
): Promise<Signal> {
  return client.signal.create({
    data: {
      id,
      source: "reddit",
      externalId: id,
      kind: "asking",
      url: `https://forum.example/${id}`,
      text: `Invented post ${id}`,
      postedAt: new Date("2026-06-01T00:00:00.000Z"),
      ...data,
    },
  });
}

export async function seedPerson(
  client: PrismaClient,
  id: string,
  data: Partial<Prisma.PersonUncheckedCreateInput> = {},
): Promise<Person> {
  return client.person.create({
    data: { id, profileUrl: `https://forum.example/user/${id}`, ...data },
  });
}

export async function seedLead(
  client: PrismaClient,
  id: string,
  owner: Pick<Prisma.LeadUncheckedCreateInput, "productId" | "organizationId">,
  data: Partial<Prisma.LeadUncheckedCreateInput> = {},
): Promise<Lead> {
  return client.lead.create({
    data: {
      id,
      campaignId: owner.productId,
      personKey: `reddit:${id}`,
      topScore: 80,
      messages: {},
      ...owner,
      ...data,
    },
  });
}
