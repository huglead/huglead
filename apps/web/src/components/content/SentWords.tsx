import { cn, Text } from "@huglead/ui";
import type { ReactNode } from "react";

interface SentWordsProps {
  storyLink: ReactNode;
  text: string;
}

export function SentWords({ storyLink, text }: Readonly<SentWordsProps>) {
  return (
    <div className="flex min-h-60 shrink-0 grow flex-col justify-between gap-5">
      <Text className={cn("text-lead-sm/6.5 wrap-anywhere whitespace-pre-wrap lg:text-lg/7.5")}>
        {text}
      </Text>
      {storyLink === null ? null : <div className="flex">{storyLink}</div>}
    </div>
  );
}
