import {
  type CampaignProduct,
  MessageMode,
  type MessageTemplate,
  type Product,
  repositories,
} from "@huglead/db";

export interface OwnTemplate {
  product: Pick<Product, "name" | "url">;
  senderName: string | null;
  subject: string | null;
  text: string;
}

export function savedTemplateText(
  templates: ReadonlyArray<Pick<MessageTemplate, "fixedText">>,
): string | null {
  return templates.find(({ fixedText }) => fixedText !== null)?.fixedText ?? null;
}

export function savedTemplateSubject(
  templates: ReadonlyArray<Pick<MessageTemplate, "fixedSubject">>,
): string | null {
  return templates.find(({ fixedSubject }) => fixedSubject !== null)?.fixedSubject ?? null;
}

export function usesOwnTemplate(
  { messageMode }: Pick<CampaignProduct, "messageMode">,
  templates: ReadonlyArray<Pick<MessageTemplate, "fixedText">>,
): boolean {
  return messageMode === MessageMode.template && savedTemplateText(templates) !== null;
}

export async function senderNameOf(organizationId: string): Promise<string | null> {
  const owner = await repositories.organizationMember.findOwnerWithUser(organizationId);
  return owner?.user.name ?? null;
}

export type OwnTemplates = ReadonlyMap<string, OwnTemplate>;

export async function ownTemplatesOf(
  campaigns: readonly CampaignProduct[],
  known?: readonly MessageTemplate[],
): Promise<OwnTemplates> {
  const writing = campaigns.filter(({ messageMode }) => messageMode === MessageMode.template);
  const organizationId = writing[0]?.organizationId;

  if (organizationId === undefined) {
    return new Map();
  }

  const [templates, senderName] = await Promise.all([
    known ?? repositories.messageTemplate.listByOrganizationId(organizationId),
    senderNameOf(organizationId),
  ]);

  return new Map(
    writing.flatMap((product) => {
      const own = templates.filter(({ campaignId }) => campaignId === product.campaignId);
      const text = savedTemplateText(own);

      return text === null
        ? []
        : [[product.campaignId, { product, senderName, subject: savedTemplateSubject(own), text }]];
    }),
  );
}
