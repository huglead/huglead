import * as z from "zod";
import { productLimits } from "../constants/product.constant.js";

type ReadAccount = (text: string) => string | null;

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
