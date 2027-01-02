import "../lib/zod-config";

import * as z from "zod";

const serverSchema = z.object({
  STAR_COUNT: z
    .union([
      z.literal("").transform(() => undefined),
      z.coerce.number<string>().int().nonnegative(),
    ])
    .optional(),
});

const parsed = serverSchema.safeParse({ STAR_COUNT: process.env["STAR_COUNT"] });

if (!parsed.success) {
  console.error("Invalid server environment variables:", z.treeifyError(parsed.error));
  throw new Error("Invalid server environment variables");
}

export const serverEnv = parsed.data;
