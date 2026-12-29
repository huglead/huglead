import type { LeadMessageDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import type { Ref } from "react";
import { MessageSurface, type MessageTone } from "./MessageSurface";

interface MessageBubbleProps {
  message: Pick<LeadMessageDto, "subject" | "text">;
  textRef?: Ref<HTMLDivElement>;
  tone?: MessageTone;
}

export function MessageBubble({
  message: { subject, text },
  textRef,
  tone,
}: Readonly<MessageBubbleProps>) {
  return (
    <MessageSurface tone={tone}>
      {subject === null ? null : (
        <Text className="mb-2 wrap-anywhere">
          <span className="text-fg-muted">Subject: </span>
          {subject}
        </Text>
      )}
      <div className="text-sm/5.5 wrap-anywhere whitespace-pre-line text-fg" ref={textRef}>
        {text}
      </div>
    </MessageSurface>
  );
}
