import * as z from "zod";
import { productLimits } from "../constants/product.constant.js";

type ReadAccount = (text: string) => string | null;

/** Text that names an account or an address, kept the way `read` writes it. */
export function accountSchema(read: ReadAccount, problem: string) {
  return z
    .string()
    .trim()
    .max(productLimits.account.MAX_LENGTH)
    .transform((text, context) => {
      const account = read(text);

      if (account === null) {
        context.addIssue({ code: "custom", message: problem });
        return z.NEVER;
      }

      return account;
    });
}
