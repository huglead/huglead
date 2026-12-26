import { AntigravityLogo, ChatGptLogo, ClaudeLogo, cn, GeminiLogo, GrokMark } from "@huglead/ui";
import type { ReactElement } from "react";
import { MENU_ASSISTANTS, type MenuAssistantId } from "../content/connect-assistants";

interface AssistantLogoProps {
  className?: string;
  id: MenuAssistantId;
}

const logos: Record<MenuAssistantId, ReactElement> = {
  antigravity: <AntigravityLogo className="size-[117%]" />,
  chatgpt: <ChatGptLogo className="size-[200%]" />,
  claude: <ClaudeLogo className="size-full" />,
  gemini: <GeminiLogo className="size-full" />,
  grok: <GrokMark className="size-full" />,
};

export function AssistantLogo({ className, id }: Readonly<AssistantLogoProps>) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex shrink-0 items-center justify-center *:shrink-0", className)}
    >
      {logos[id]}
    </span>
  );
}

interface AssistantLogoStackProps {
  className?: string;
}

export function AssistantLogoStack({ className }: Readonly<AssistantLogoStackProps>) {
  return (
    <span aria-hidden="true" className={cn("flex shrink-0", className)}>
      {MENU_ASSISTANTS.map(({ id }) => (
        <span
          className={cn(
            "flex size-6 items-center justify-center rounded-full border border-border bg-bg",
            "not-first:-ml-1",
          )}
          key={id}
        >
          <AssistantLogo className="size-3.5" id={id} />
        </span>
      ))}
    </span>
  );
}
