import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import * as z from "zod";

export const DEFAULT_PAGE = 20;

export const LINKEDIN = "linkedin";

export const ProviderSchema = z.enum([LINKEDIN, "google", "outlook", "imap"]);

const PageQuerySchema = z.object({
  cursor: z.coerce.number().int().default(0),
  limit: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
});

export interface FakeAccount {
  id: string;
  is_locked: boolean;
  name: string;
  provider: z.infer<typeof ProviderSchema>;
  status: string;
  user_id: string;
}

export interface UnipileFailure {
  detail?: string;
  status: ContentfulStatusCode;
  type: string;
}

export interface FakePartOptions {
  accountIn: (c: Context) => FakeAccount | Response;
  refuse: (c: Context, failure: UnipileFailure) => Response;
}

export function pageOf(c: Context, items: readonly object[], object: string): Response {
  const { cursor, limit } = PageQuerySchema.parse(c.req.query());
  const next = cursor + limit;

  return c.json({
    object,
    data: items.slice(cursor, next),
    ...(next < items.length && { next_cursor: String(next) }),
  });
}
