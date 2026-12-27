import * as z from "zod";

type TextSchema = z.ZodType<string, string>;

export function optionalSchema(schema: TextSchema) {
  return z
    .string()
    .trim()
    .transform((text, context) => {
      if (text === "") {
        return null;
      }

      const parsed = schema.safeParse(text);

      if (parsed.success) {
        return parsed.data;
      }

      context.addIssue({ code: "custom", message: parsed.error.issues[0]?.message });
      return z.NEVER;
    });
}
