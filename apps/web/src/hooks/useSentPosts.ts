"use client";

import type { ContentNetwork, ContentPostSummaryDto } from "@huglead/shared/dtos";
import { useEffect, useEffectEvent, useRef } from "react";
import { type SentNews, sentNews } from "../lib/content-sending";

const BACK_IN_DRAFTS: SentNews = {
  line: "The post didn't go out. It's back in your drafts.",
  tone: "error",
};

export function useSentPosts(
  posts: readonly ContentPostSummaryDto[] | undefined,
  onSent: (postId: string, news: SentNews) => void,
): void {
  const sent = useRef(new Map<string, ReadonlySet<ContentNetwork>>());

  const check = useEffectEvent(({ id, status, versions }: ContentPostSummaryDto) => {
    const before = sent.current.get(id) ?? new Set();
    const sending = versions.filter(({ state }) => state === "sending");

    if (sending.length > 0) {
      sent.current.set(id, new Set([...before, ...sending.map(({ network }) => network)]));
    } else if (before.size > 0) {
      sent.current.delete(id);
      onSent(
        id,
        status === "out"
          ? sentNews(versions.filter(({ network }) => before.has(network)))
          : BACK_IN_DRAFTS,
      );
    }
  });

  useEffect(() => posts?.forEach((post) => check(post)), [posts]);
}
