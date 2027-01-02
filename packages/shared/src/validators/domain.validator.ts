import * as z from "zod";
import { readDomainName } from "../utils/domain-name.util.js";

const MAX_TYPED_LENGTH = 100;

const DomainNameSchema = z
  .string()
  .max(MAX_TYPED_LENGTH)
  .transform((text, context) => {
    const { name } = readDomainName(text);

    if (name === null) {
      context.addIssue({ code: "custom", message: "Enter a .com domain" });
      return z.NEVER;
    }

    return name;
  });

export const DomainSearchQuerySchema = z.object({
  name: DomainNameSchema.optional().describe(
    "The domain to look for. `.com` is added when it has no ending. Omit it for suggestions only.",
  ),
});

export type DomainSearchQuery = z.input<typeof DomainSearchQuerySchema>;

export const BuyDomainBodySchema = z.object({
  name: DomainNameSchema.describe("The domain to buy. `.com` is added when it has no ending."),
});

export type BuyDomainBody = z.infer<typeof BuyDomainBodySchema>;
