import { DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import type { LeadMessageDto } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import { MessageBubble } from "@web/components/leads/MessageBubble";
import { useLayoutEffect, useState } from "react";
import { pressStyle } from "../kit/math/motion";

interface CopyButtonProps {
  copied?: boolean;
  press?: number;
}

export function CopyButton({ copied = false, press = 0 }: Readonly<CopyButtonProps>) {
  const [done, setDone] = useState(false);

  useLayoutEffect(() => {
    setDone(copied);
  }, [copied]);

  return (
    <div className="w-24" style={pressStyle(press)}>
      <Button className="w-24" doneLabel="Copied" holdDone status={done ? "success" : "idle"}>
        <DocumentDuplicateIcon aria-hidden="true" />
        Copy
      </Button>
    </div>
  );
}

interface MessageCardProps extends CopyButtonProps {
  message: Pick<LeadMessageDto, "subject" | "text">;
}

export function MessageCard({ copied, message, press }: Readonly<MessageCardProps>) {
  return (
    <div className="flex flex-col gap-3">
      <MessageBubble message={message} />
      <CopyButton copied={copied} press={press} />
    </div>
  );
}
