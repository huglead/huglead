import type { Ref } from "react";
import { MessageSurface, type MessageTone } from "./MessageSurface";

interface MessageBubbleProps {
  text: string;
  textRef?: Ref<HTMLDivElement>;
  tone?: MessageTone;
}

export function MessageBubble({ text, textRef, tone }: Readonly<MessageBubbleProps>) {
  return (
    <MessageSurface tone={tone}>
      <div className="text-sm/5.5 wrap-anywhere whitespace-pre-line text-fg" ref={textRef}>
        {text}
      </div>
    </MessageSurface>
  );
}
