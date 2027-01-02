"use client";

import { Radio } from "@base-ui/react/radio";
import { PlusIcon } from "@heroicons/react/24/outline";
import type { SequenceStep, SequenceTemplate } from "@huglead/shared/dtos";
import { channelsOf, recommendedTemplate } from "@huglead/shared/sequence";
import { Chip, cn } from "@huglead/ui";
import { sendingAccountNames } from "../../../lib/sending";
import { ChannelIcon } from "./ChannelIcon";
import { SequenceThumbnail } from "./SequenceThumbnail";

interface TemplateCardProps {
  id: SequenceTemplate;
  name: string;
  steps: readonly SequenceStep[];
}

export function TemplateCard({ id, name, steps }: Readonly<TemplateCardProps>) {
  return (
    <Radio.Root
      className={cn(
        "@container flex cursor-pointer flex-col overflow-clip rounded-card bg-bg-control ring",
        "ring-border-strong transition-[box-shadow] duration-150 ease-quick",
        "hover:ring-control-line data-checked:ring-2 data-checked:ring-accent",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
      )}
      value={id}
    >
      <span
        className={cn(
          "grid h-29 w-full place-items-center border-b border-border canvas-dots px-2.5",
          "[--canvas-dot-gap:14px]",
        )}
      >
        {steps.length === 0 ? (
          <span
            className={cn(
              "grid size-8 place-items-center rounded-control border-[1.5px] border-dashed",
              "border-border-strong text-fg-faint",
            )}
          >
            <PlusIcon className="size-4.5" />
          </span>
        ) : (
          <SequenceThumbnail steps={steps} />
        )}
      </span>
      <span
        className={cn(
          "flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5 text-sm/5",
          "font-medium",
        )}
      >
        <span className="min-w-0 flex-1">{name}</span>
        {id === recommendedTemplate ? (
          <span className="flex @max-[16.5rem]:order-last @max-[16.5rem]:w-full">
            <Chip color="accent">Recommended</Chip>
          </span>
        ) : null}
        <span className="flex shrink-0 gap-1.5 text-fg-muted empty:hidden">
          {channelsOf(steps).map((channel) => (
            <span className="flex" key={channel}>
              <ChannelIcon channel={channel} className="size-3.75" />
              <span className="sr-only">{sendingAccountNames[channel]}</span>
            </span>
          ))}
        </span>
      </span>
    </Radio.Root>
  );
}
