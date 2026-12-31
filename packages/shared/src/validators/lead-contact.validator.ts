import * as z from "zod";
import { productLimits } from "../constants/product.constant.js";
import { companyAddress } from "../utils/own-account.util.js";
import { linkedinPersonUrl, xPersonUrl } from "../utils/person-profile.util.js";
import { accountSchema } from "./account-address.validator.js";
import { visibleTextSchema } from "./visible-text.validator.js";

const { leadCompany, leadEmail, leadLocation, leadName, leadPosition } = productLimits;
const WHITESPACE = /\s+/g;

function lineSchema(maxLength: number): z.ZodString {
  return visibleTextSchema(maxLength).overwrite((text) => text.replace(WHITESPACE, " "));
}

function isCompany(text: string): boolean {
  const address = companyAddress(text);
  return address === null || address.type === "website";
}

export const leadContactSchemas = {
  company: lineSchema(leadCompany.MAX_LENGTH).refine(
    isCompany,
    "Enter a name or website, like Acme or acme.com",
  ),
  email: z.string().trim().pipe(z.email("Enter a valid email").max(leadEmail.MAX_LENGTH)),
  linkedinUrl: accountSchema(
    linkedinPersonUrl,
    "Enter a LinkedIn profile, like linkedin.com/in/name",
  ),
  location: lineSchema(leadLocation.MAX_LENGTH),
  name: lineSchema(leadName.MAX_LENGTH),
  position: lineSchema(leadPosition.MAX_LENGTH),
  xUrl: accountSchema(xPersonUrl, "Enter an X profile, like x.com/name"),
} as const satisfies Record<string, z.ZodType<string, string>>;

export const EditLeadContactBodySchema = z
  .object({
    company: leadContactSchemas.company.nullable(),
    email: leadContactSchemas.email.nullable(),
    linkedinUrl: leadContactSchemas.linkedinUrl.nullable(),
    location: leadContactSchemas.location.nullable(),
    name: leadContactSchemas.name.nullable(),
    position: leadContactSchemas.position.nullable(),
    xUrl: leadContactSchemas.xUrl.nullable(),
  })
  .partial()
  .describe("Null puts back what Huglead found, and a field that is left out stays as it is");

export type EditLeadContactBody = z.infer<typeof EditLeadContactBodySchema>;
