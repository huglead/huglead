import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { MENU_ASSISTANTS } from "../../content/connect-assistants";
import {
  LANDING_FAQ,
  type LandingChannel,
  type LandingFaqAnswers,
  type LandingFaqId,
} from "../../content/marketing-copy";
import { AssistantLogo } from "../AssistantLogo";
import { LandingChannelIcon } from "./LandingChannelIcon";
import { LandingFaqChat, type LandingFaqEntry } from "./LandingFaqChat";
import { LandingHeadline } from "./LandingHeadline";

interface LandingFaqProps {
  answers: LandingFaqAnswers;
}

interface LogoDisc {
  id: string;
  logo: ReactNode;
}

const HEADING_ID = "questions-heading";

const OPENING: readonly LandingFaqId[] = ["difference", "sources", "messages"];
const WAITING: readonly LandingFaqId[] = ["assistants", "cost", "limit", "license"];

const CHANNELS: ReadonlyArray<{ channel: LandingChannel; className: string }> = [
  { channel: "reddit", className: cn("size-4.25") },
  { channel: "x", className: cn("size-3.5") },
  { channel: "linkedin", className: cn("size-3.75") },
  { channel: "news", className: cn("size-4.25 text-landing-fg-muted") },
];

function LogoDiscs({ discs }: Readonly<{ discs: readonly LogoDisc[] }>) {
  return (
    <span aria-hidden="true" className="mt-3.5 flex gap-1.5">
      {discs.map(({ id, logo }) => (
        <span className="flex size-8 items-center justify-center rounded-full bg-bg" key={id}>
          {logo}
        </span>
      ))}
    </span>
  );
}

const LOGOS: Partial<Record<LandingFaqId, ReactNode>> = {
  assistants: (
    <LogoDiscs
      discs={MENU_ASSISTANTS.map(({ id }) => ({
        id,
        logo: <AssistantLogo className="size-4.25" id={id} />,
      }))}
    />
  ),
  sources: (
    <LogoDiscs
      discs={CHANNELS.map(({ channel, className }) => ({
        id: channel,
        logo: <LandingChannelIcon channel={channel} className={className} />,
      }))}
    />
  ),
};

function entriesOf(ids: readonly LandingFaqId[], answers: LandingFaqAnswers): LandingFaqEntry[] {
  return ids.flatMap((id) => {
    const copy = answers[id];

    return copy === undefined ? [] : [{ ...copy, id, logos: LOGOS[id] }];
  });
}

export function LandingFaq({ answers }: Readonly<LandingFaqProps>) {
  return (
    <section
      aria-labelledby={HEADING_ID}
      className={cn(
        "overflow-x-clip bg-linear-to-b from-landing-dusk-high from-45% to-landing-dusk-low px-5",
        "py-18 sm:px-6 landing-tile:py-24 xl:pt-28 xl:pb-30",
      )}
      id="questions"
    >
      <div className="mx-auto flex max-w-249 flex-col gap-9 landing-tile:gap-12">
        <LandingHeadline
          first={LANDING_FAQ.first}
          id={HEADING_ID}
          second={LANDING_FAQ.second}
          size="section"
        />
        <LandingFaqChat
          hint={LANDING_FAQ.hint}
          opening={entriesOf(OPENING, answers)}
          waiting={entriesOf(WAITING, answers)}
        />
      </div>
    </section>
  );
}
