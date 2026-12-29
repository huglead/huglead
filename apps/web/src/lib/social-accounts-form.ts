import type { ProductDto } from "@huglead/shared/dtos";
import { confirmedAccounts, type SocialAccounts } from "@huglead/shared/utils";
import { ownAccountSchemas, type UpdateProductBody } from "@huglead/shared/validators";
import * as z from "zod";
import { pickFields, withoutOvertaken } from "./changed-fields";
import { nameList } from "./name-list";
import { optionalSchema } from "./optional-schema";
import { isNotFoundOnX } from "./x-accounts-not-found";

export const SocialAccountsFormSchema = z.object({
  companyLinkedinUrl: optionalSchema(ownAccountSchemas.companyLinkedinUrl),
  companyXHandle: optionalSchema(ownAccountSchemas.companyXHandle),
  personalLinkedinUrl: optionalSchema(ownAccountSchemas.personalLinkedinUrl),
  personalXHandle: optionalSchema(ownAccountSchemas.personalXHandle),
});

export type SocialAccountsFormValues = z.input<typeof SocialAccountsFormSchema>;
export type SavedSocialAccounts = z.output<typeof SocialAccountsFormSchema>;

const EMPTY_ACCOUNTS: SocialAccountsFormValues = {
  companyLinkedinUrl: "",
  companyXHandle: "",
  personalLinkedinUrl: "",
  personalXHandle: "",
};

export interface AccountField {
  label: string;
  name: keyof SocialAccountsFormValues;
  placeholder: string;
  readsText: string;
}

const ON_X = "Huglead reads replies, mentions and new followers.";

export const companyAccountFields: readonly AccountField[] = [
  {
    label: "Company LinkedIn",
    name: "companyLinkedinUrl",
    placeholder: "linkedin.com/company/acme",
    readsText:
      "Huglead reads the comments and reactions on its posts, and up to 50 followers a month.",
  },
  { label: "Company X", name: "companyXHandle", placeholder: "@acme", readsText: ON_X },
];

export const personalAccountFields: readonly AccountField[] = [
  {
    label: "Your LinkedIn",
    name: "personalLinkedinUrl",
    placeholder: "linkedin.com/in/you",
    readsText: "Huglead reads the comments and reactions on your posts.",
  },
  { label: "Your X", name: "personalXHandle", placeholder: "@you", readsText: ON_X },
];

function writtenPage(url: string | null): string {
  return (url ?? "").replace("https://", "");
}

function writtenAccounts(accounts: SocialAccounts): SocialAccountsFormValues {
  return {
    companyLinkedinUrl: writtenPage(accounts.companyLinkedinUrl),
    companyXHandle: accounts.companyXHandle ?? "",
    personalLinkedinUrl: writtenPage(accounts.personalLinkedinUrl),
    personalXHandle: accounts.personalXHandle ?? "",
  };
}

export function toFoundAccountsFormValues(product: ProductDto | null): SocialAccountsFormValues {
  return product === null ? EMPTY_ACCOUNTS : writtenAccounts(product.ownAccounts);
}

export function toSocialAccountsFormValues({
  ownAccounts,
}: Pick<ProductDto, "ownAccounts">): SocialAccountsFormValues {
  return writtenAccounts(confirmedAccounts(ownAccounts));
}

export function accountsToSave(
  accounts: SavedSocialAccounts,
  before: SocialAccountsFormValues,
  latest: ProductDto,
): Partial<SavedSocialAccounts> {
  const kept = withoutOvertaken(
    writtenAccounts(accounts),
    before,
    toFoundAccountsFormValues(latest),
  );

  return pickFields(accounts, (name) => name in kept);
}

export function socialAccountsChangesSchema(
  saved: SocialAccountsFormValues,
): z.ZodType<UpdateProductBody, SocialAccountsFormValues> {
  return SocialAccountsFormSchema.transform((accounts) => {
    const written = writtenAccounts(accounts);
    return { ownAccounts: pickFields(accounts, (name) => written[name] !== saved[name]) };
  });
}

export function foundAccounts(
  { ownAccounts }: Pick<ProductDto, "ownAccounts">,
  typed: Partial<SocialAccountsFormValues>,
): Partial<SocialAccountsFormValues> | null {
  const { confirmed } = ownAccounts;
  const written = writtenAccounts(ownAccounts);
  const found = pickFields(
    written,
    (name) =>
      written[name] !== "" && !confirmed.includes(name) && (typed[name] ?? "").trim() === "",
  );

  return Object.keys(found).length === 0 ? null : found;
}

const X_FIELDS = ["companyXHandle", "personalXHandle"] as const;
const NOT_FOUND_TEXT = "We couldn't find this account on X. Check the spelling.";

export function notFoundTexts(
  typed: Partial<SocialAccountsFormValues>,
  notFound: readonly string[],
): Partial<SocialAccountsFormValues> {
  const names = X_FIELDS.filter((name) => {
    const handle = SocialAccountsFormSchema.shape[name].safeParse(typed[name]).data ?? null;
    return isNotFoundOnX(handle, notFound);
  });

  return Object.fromEntries(names.map((name) => [name, NOT_FOUND_TEXT]));
}

export function accountNameList(accounts: Partial<SocialAccountsFormValues>): string {
  const { companyLinkedinUrl, companyXHandle, personalLinkedinUrl, personalXHandle } = accounts;
  const pages = [companyLinkedinUrl, personalLinkedinUrl].filter((page) => page !== undefined);
  const handles = [companyXHandle, personalXHandle]
    .filter((handle) => handle !== undefined)
    .map((handle) => `@${handle}`);

  return nameList.format([...pages, ...handles]);
}
