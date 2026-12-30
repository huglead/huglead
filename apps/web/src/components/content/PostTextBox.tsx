"use client";

import { contentLimits } from "@huglead/shared/constants";
import type { ContentNetwork } from "@huglead/shared/dtos";
import { xPostLength } from "@huglead/shared/utils";
import { cn, Text, Textarea } from "@huglead/ui";
import { type ReactNode, useId } from "react";
import type { PostText } from "../../hooks/usePostText";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";
import { hasWebAddress } from "../../lib/content-posts";

interface PostTextBoxProps {
  isFresh: boolean;
  network: ContentNetwork;
  storyLink: ReactNode;
  text: PostText;
}

interface XFootProps {
  countId: string;
  value: string;
}

function XFoot({ countId, value }: Readonly<XFootProps>) {
  const length = xPostLength(value);
  const isTooLong = length > contentLimits.MAX_X_POST_LENGTH;

  return (
    <>
      <Text className="min-w-0 flex-1 pb-0.5 pl-1.5 text-dense/4.5 text-fg-muted" role="status">
        {hasWebAddress(value) ? "X posts go out without working links." : null}
      </Text>
      <Text
        className={cn(
          "shrink-0 pr-1.5 pb-0.5 text-dense/4.5 tabular-nums",
          isTooLong ? "font-medium text-danger" : "text-fg-muted",
        )}
        id={countId}
      >
        {length}/{contentLimits.MAX_X_POST_LENGTH}
      </Text>
    </>
  );
}

export function PostTextBox({
  isFresh,
  network,
  storyLink,
  text: { area, change, value },
}: Readonly<PostTextBoxProps>) {
  const countId = useId();
  const isX = network === "x";

  return (
    <div
      className={cn(
        "flex min-h-60 shrink-0 grow flex-col rounded-control ring ring-border",
        "transition-shadow duration-150 ease-quick hover:ring-border-strong",
        "has-[textarea:focus]:ring-2 has-[textarea:focus]:ring-accent",
        isFresh ? "motion-safe:animate-panel-in" : "",
      )}
      {...area}
    >
      <Textarea
        aria-describedby={isX ? countId : undefined}
        aria-label={`${CONTENT_NETWORK_NAMES[network]} post`}
        className={cn(
          "field-sizing-content shrink-0 grow rounded-control px-3.5 py-3",
          "text-lead-sm/6.5 lg:px-5 lg:py-4 lg:text-lg/7.5",
        )}
        maxLength={contentLimits.MAX_SAVED_TEXT_LENGTH[network]}
        onChange={({ target }) => change(target.value)}
        value={value}
        variant="bare"
      />
      <div className="flex items-end gap-3 p-2">
        {isX ? <XFoot countId={countId} value={value} /> : storyLink}
      </div>
    </div>
  );
}
