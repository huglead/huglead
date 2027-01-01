"use client";

import type { LeadMessageDto, MessageChannel } from "@huglead/shared/dtos";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@huglead/ui";
import { type ReactNode, useState } from "react";
import { messageChannelLabels } from "../../lib/lead-labels";

interface MessageTabsProps {
  children: (message: LeadMessageDto) => ReactNode;
  messages: readonly LeadMessageDto[];
  preferredChannel?: MessageChannel | null;
}

interface ChannelTabsProps extends MessageTabsProps {
  bestChannel: MessageChannel;
}

function ChannelTabs({
  bestChannel,
  children,
  messages,
  preferredChannel,
}: Readonly<ChannelTabsProps>) {
  const [firstChannel] = useState(bestChannel);
  const [picked, setPicked] = useState<MessageChannel | null>(null);
  const preferred = messages.find(({ channel }) => channel === preferredChannel)?.channel;

  return (
    <Tabs onValueChange={setPicked} value={picked ?? preferred ?? firstChannel}>
      <TabsList activateOnFocus aria-label="Where to send it" className="mb-3.75">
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

export function MessageTabs({ children, messages, preferredChannel }: Readonly<MessageTabsProps>) {
  const [best] = messages;

  if (best === undefined || messages.length === 1) {
    return best === undefined ? null : children(best);
  }

  const channels = messages.map(({ channel }) => channel).toSorted();

  return (
    <ChannelTabs
      bestChannel={best.channel}
      key={channels.join()}
      messages={messages}
      preferredChannel={preferredChannel}
    >
      {children}
    </ChannelTabs>
  );
}
