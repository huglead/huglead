import type { MessageChannel } from "@huglead/storage-values";
import type { MessageTemplate } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { countChunked } from "../d1-columns.js";

export type MessageTemplateCreate = Pick<
  MessageTemplate,
  "channel" | "instructions" | "organizationId" | "productId" | "text"
> & { campaignId: string };

type FixedTemplateUpdate = Partial<Pick<MessageTemplate, "fixedSubject"> & { fixedText: string }>;

interface UpdateIfVersionInput {
  campaignId: string;
  channel: MessageChannel;
  instructions: string;
  text: string;
  version: number;
}

const INSERTED_COLUMNS = 9;

export interface MessageTemplateDelegate {
  deleteMany(args: { where: Prisma.MessageTemplateWhereInput }): Promise<{ count: number }>;
  findMany(args: {
    where: Prisma.MessageTemplateWhereInput;
    orderBy: { channel: "asc" };
  }): Promise<MessageTemplate[]>;
  updateMany(args: {
    where: Prisma.MessageTemplateWhereInput;
    data: Prisma.MessageTemplateUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface MessageTemplateRepositoryParams {
  messageTemplate: MessageTemplateDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class MessageTemplateRepository {
  public constructor(private readonly prisma: MessageTemplateRepositoryParams) {}

  public async createMissing(
    templates: readonly MessageTemplateCreate[],
    tx: MessageTemplateRepositoryParams = this.prisma,
  ): Promise<void> {
    const now = new Date();

    await countChunked(
      templates,
      async (chunk) => {
        const rows = chunk.map(
          ({ campaignId, channel, instructions, organizationId, productId, text }) => Prisma.sql`(
            ${crypto.randomUUID()}, ${organizationId}, ${productId}, ${campaignId}, ${channel},
            ${text}, ${instructions}, ${now}, ${now}
          )`,
        );

        return tx.$executeRaw(Prisma.sql`
          INSERT INTO "message_template" (
            "id", "organizationId", "productId", "campaignId", "channel", "text", "instructions",
            "createdAt", "updatedAt"
          )
          VALUES ${Prisma.join(rows)}
          ON CONFLICT DO NOTHING
        `);
      },
      INSERTED_COLUMNS,
    );
  }

  public async deleteWithoutFixedText(
    campaignId: string,
    tx: MessageTemplateRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.messageTemplate.deleteMany({ where: { campaignId, fixedText: null } });
  }

  public async listByCampaignId(
    campaignId: string,
    tx: MessageTemplateRepositoryParams = this.prisma,
  ): Promise<MessageTemplate[]> {
    return tx.messageTemplate.findMany({ where: { campaignId }, orderBy: { channel: "asc" } });
  }

  public async listByOrganizationId(
    organizationId: string,
    tx: MessageTemplateRepositoryParams = this.prisma,
  ): Promise<MessageTemplate[]> {
    return tx.messageTemplate.findMany({ where: { organizationId }, orderBy: { channel: "asc" } });
  }

  public async saveFixedText(
    campaignId: string,
    { fixedSubject, fixedText }: FixedTemplateUpdate,
    tx: MessageTemplateRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.messageTemplate.updateMany({
      where: { campaignId },
      data: { fixedSubject, fixedText },
    });

    return count > 0;
  }

  public async updateIfVersion(
    { campaignId, channel, instructions, text, version }: UpdateIfVersionInput,
    tx: MessageTemplateRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.messageTemplate.updateMany({
      where: { campaignId, channel, version },
      data: { instructions, text, version: { increment: 1 } },
    });

    return count > 0;
  }
}
