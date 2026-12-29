import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import * as z from "zod";

export const DEFAULT_PAGE = 20;

export const LINKEDIN = "linkedin";

export const ProviderSchema = z.enum([LINKEDIN, "google", "outlook", "imap"]);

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
  page: (c: Context, items: readonly object[], object: string) => Response;
  refuse: (c: Context, failure: UnipileFailure) => Response;
}
