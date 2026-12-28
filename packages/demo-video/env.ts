import * as z from "zod";

const EnvSchema = z.object({ WEB_PORT: z.coerce.number().int().positive().default(26440) });

export const env = EnvSchema.parse(process.env);
