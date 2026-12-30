import type { ContentNetwork } from "@huglead/storage-values";

export const contentNetworks: readonly ContentNetwork[] = ["linkedin", "x"];

export const contentLimits = {
  MAX_LISTED_POSTS: 500,
  MAX_SAVED_TEXT_LENGTH: { linkedin: 3000, x: 1000 } satisfies Record<ContentNetwork, number>,
  MAX_X_POST_LENGTH: 280,
} as const;
