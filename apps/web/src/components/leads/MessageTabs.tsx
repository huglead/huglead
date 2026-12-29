"use client";

import type { LeadMessageDto, MessageChannel } from "@huglead/shared/dtos";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@huglead/ui";
import { type ReactNode, useState } from "react";
import { messageChannelLabels } from "../../lib/lead-labels";

interface MessageTabsProps {
  answeredChannel?: MessageChannel | null;
  children: (message: LeadMessageDto) => ReactNode;
  messages: readonly LeadMessageDto[];
}

interface ChannelTabsProps extends MessageTabsProps {
  bestChannel: MessageChannel;
}

function ChannelTabs({
  answeredChannel,
  bestChannel,
  children,
  messages,
}: Readonly<ChannelTabsProps>) {
  const [firstChannel] = useState(bestChannel);
  const [picked, setPicked] = useState<MessageChannel | null>(null);
  const answered = messages.find(({ channel }) => channel === answeredChannel)?.channel;

  return (
    <Tabs onValueChange={setPicked} value={picked ?? answered ?? firstChannel} variant="pill">
      <TabsList aria-label="Where to send it" className="mb-3">
        {messages.map(({ channel }) => (
          <TabsTab key={channel} value={channel}>
            {messageChannelLabels[channel]}
          </TabsTab>
        ))}
      </TabsList>
      {messages.map((message) => (
        <TabsPanel key={message.channel} value={message.channel}>
          {children(message)}
        </TabsPanel>
      ))}
    </Tabs>
  );
}

export function MessageTabs({ answeredChannel, children, messages }: Readonly<MessageTabsProps>) {
  const [best] = messages;

  if (best === undefined || messages.length === 1) {
    return best === undefined ? null : children(best);
  }

  const channels = messages.map(({ channel }) => channel).toSorted();

  return (
    <ChannelTabs
      answeredChannel={answeredChannel}
      bestChannel={best.channel}
      key={channels.join()}
      messages={messages}
    >
      {children}
    </ChannelTabs>
  );
}
