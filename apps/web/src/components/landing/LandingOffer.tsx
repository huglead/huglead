import { CheckIcon } from "@heroicons/react/24/outline";
import { cn, Heading, Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { LANDING_INCLUDED_LABEL, type LandingOfferCopy } from "../../content/marketing-copy";
import { PRICING_PHOTO } from "./landing-photos";
import { LandingHeadline } from "./LandingHeadline";
import { LandingNightfall } from "./LandingNightfall";
import { LandingPhoto } from "./LandingPhoto";
import { LandingReveal } from "./LandingReveal";

interface LandingOfferProps {
  children: ReactNode;
  copy: LandingOfferCopy;
  footer?: ReactNode;
  id: string;
}

const tickDelayClassNames = [
  cn("reveal-shown:[animation-delay:300ms]"),
  cn("reveal-shown:[animation-delay:420ms]"),
  cn("reveal-shown:[animation-delay:540ms]"),
  cn("reveal-shown:[animation-delay:660ms]"),
];

type AmountHalfProps = Pick<LandingOfferProps, "children"> &
  Pick<LandingOfferCopy, "amount" | "unit">;

function AmountHalf({ amount, children, unit }: Readonly<AmountHalfProps>) {
  return (
    <div
      className={cn(
        "relative isolate flex h-99 flex-col overflow-clip rounded-t-landing-panel px-6 pt-8",
        "max-[22.5rem]:px-5 sm:h-120 sm:rounded-t-landing-tile sm:px-12 sm:pt-12",
        "landing-panel:w-1/2 landing-panel:rounded-tr-none landing-panel:rounded-bl-landing-tile",
      )}
    >
      <LandingNightfall className="-z-1 bg-bg">
        <div
          className={cn(
            "absolute top-10 left-1/2 h-89 w-124.5 -translate-x-1/2 sm:top-17.5 sm:h-102.5",
            "mask-[linear-gradient(transparent,black_220px)]",
          )}
        >
          <LandingPhoto alt="" photo={PRICING_PHOTO} />
        </div>
      </LandingNightfall>

      <Text className="flex items-end gap-3.5">
        <span className="font-landing-light text-landing-price font-light tracking-landing-score">
          {amount}
        </span>{" "}
        <span
          className={cn(
            "pb-2.75 text-lg/6.75 tracking-landing-copy whitespace-nowrap text-landing-fg-muted",
            "sm:pb-3.25",
          )}
        >
          {unit}
        </span>
      </Text>

      {children}
    </div>
  );
}

function IncludedHalf({ included }: Readonly<Pick<LandingOfferCopy, "included">>) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 px-6 pt-7 pb-3 max-[22.5rem]:px-5",
        "sm:gap-5 sm:px-12 sm:pt-13.5 sm:pb-9 landing-panel:w-1/2",
      )}
    >
      <Heading className="text-2xl/7.5 font-normal tracking-title sm:text-heading-28/8.5" level={3}>
        {LANDING_INCLUDED_LABEL}
      </Heading>
      <ul>
        {included.map((line, index) => (
          <li
            className={cn(
              "flex min-h-18 items-center gap-3.5 border-landing-line-list py-3 not-last:border-b",
              "sm:min-h-20.5",
            )}
            key={line}
          >
            <CheckIcon
              aria-hidden="true"
              className={cn(
                "size-5 shrink-0 text-accent [stroke-dasharray:25]",
                "reveal-waiting:[stroke-dashoffset:25] reveal-shown:animate-landing-tick",
                tickDelayClassNames[index],
              )}
              strokeWidth={1.8}
            />
            <Text
              as="span"
              className="text-base/5.75 tracking-landing-copy text-pretty text-landing-fg-sky sm:text-lead/6.25"
            >
              {line}
            </Text>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LandingOffer({
  children,
  copy: { amount, first, included, second, unit },
  footer,
  id,
}: Readonly<LandingOfferProps>) {
  const headingId = `${id}-heading`;

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "bg-linear-to-b from-landing-dawn from-60% to-landing-dusk-high px-5 pt-18 pb-20",
        "sm:px-6 landing-tile:py-24 xl:pt-28 xl:pb-32",
      )}
      id={id}
    >
      <LandingHeadline
        className="text-center"
        first={first}
        id={headingId}
        second={second}
        size="section"
      />

      <LandingReveal className="mt-8 sm:mt-10 landing-panel:mt-14">
        <div
          className={cn(
            "relative mx-auto max-w-124.5 rounded-landing-panel bg-bg shadow-landing-price",
            "sm:rounded-landing-tile landing-panel:flex landing-panel:max-w-249",
          )}
        >
          <AmountHalf amount={amount} unit={unit}>
            {children}
          </AmountHalf>
          <IncludedHalf included={included} />
        </div>
      </LandingReveal>

      {footer}
    </section>
  );
}
