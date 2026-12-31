"use client";

import { ArrowRightIcon } from "@heroicons/react/24/outline";
import { authQueryParams, routes } from "@huglead/shared/constants";
import { ButtonIcon, cn, PlainInput, Text } from "@huglead/ui";
import { type ReactNode, useId } from "react";
import { LANDING_COPY, LANDING_HERO } from "../../content/marketing-copy";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useWebsiteField, WEBSITE_FIELD_ID } from "../../hooks/useWebsiteField";
import { UNDER_SM } from "./landing-media";

interface LandingWebsiteFormProps {
  children: ReactNode;
  note?: string;
}

const { headline } = LANDING_HERO;

const textClassName = cn("tracking-landing-section [text-rendering:geometricPrecision]");

const typedClassName = cn(
  textClassName,
  "text-[length:max(1rem,min(1.625rem,7.2vw)*var(--fit,1))]",
  "sm:text-[length:max(1rem,0.3em,0.72em*var(--fit,1))]",
);

const calmRingClassName = cn(
  "inset-ring-landing-field-line has-[input:focus]:ring-4 has-[input:focus]:ring-landing-focus",
  "sm:has-[input:focus]:ring-6",
);

const problemRingClassName = cn("ring-4 ring-danger/40 inset-ring-danger sm:ring-6");

export function LandingWebsiteForm({ children, note }: Readonly<LandingWebsiteFormProps>) {
  const { inputRef, problem, readTyped, rulerRef, slotRef, submit, typed } = useWebsiteField();
  const problemId = useId();
  const isPhone = useMediaQuery(UNDER_SM);

  const message =
    problem === undefined ? null : (
      <Text
        as="span"
        className={cn(
          "font-sans text-row/5.25 font-medium tracking-body text-balance text-landing-danger",
          "max-sm:px-2",
        )}
        id={problemId}
        role="alert"
      >
        {problem === "empty" ? LANDING_HERO.emptyWebsite : LANDING_HERO.invalidWebsite}
      </Text>
    );
  const rowMessage = isPhone ? null : message;

  return (
    <>
      <div className="w-full font-landing-light text-landing-hero font-light tracking-landing-hero text-fg">
        <span aria-hidden="true" className="block text-balance">
          {headline.start}
          <span className="sm:hidden"> {headline.what}</span>
        </span>
        <div
          className={cn(
            "mt-3 grid items-center gap-y-3 sm:gap-x-[0.24em]",
            "sm:grid-cols-[1fr_minmax(0,8.6em)_1fr]",
          )}
        >
          <span aria-hidden="true" className="justify-self-end max-sm:hidden">
            {headline.what}
          </span>
          <form
            action={routes.signup}
            className={cn(
              "flex h-18 items-center gap-2 rounded-landing-panel bg-bg-control pr-2.5 pl-5",
              "shadow-landing-price inset-ring to-auth-field transition-shadow duration-150 ease-quick",
              "sm:h-[1.42em] sm:gap-[0.2em] sm:rounded-landing-field sm:pr-[0.16em] sm:pl-[0.32em]",
              problem === undefined ? calmRingClassName : problemRingClassName,
            )}
            method="get"
            onSubmit={submit}
          >
            <span
              className="relative h-full min-w-0 flex-1 overflow-x-clip text-left"
              ref={slotRef}
            >
              <PlainInput
                aria-describedby={problem === undefined ? undefined : problemId}
                aria-invalid={problem !== undefined}
                aria-label={LANDING_HERO.websiteLabel}
                autoCapitalize="none"
                autoComplete="url"
                autoCorrect="off"
                className={cn("h-full scroll-mt-[100vh] to-auth-typed", typedClassName)}
                enterKeyHint="go"
                framed={false}
                id={WEBSITE_FIELD_ID}
                inputMode="url"
                name={authQueryParams.WEBSITE}
                onChange={readTyped}
                placeholder={LANDING_HERO.websitePlaceholder}
                ref={inputRef}
                spellCheck={false}
                type="text"
              />
              <span
                aria-hidden="true"
                className={cn(
                  textClassName,
                  "invisible absolute top-0 left-0 pr-[0.1em] whitespace-pre",
                  "text-[length:min(1.625rem,7.2vw)] sm:text-[0.72em]",
                )}
                ref={rulerRef}
              >
                {typed}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none invisible absolute top-1/2 left-0 max-w-full -translate-y-1/2",
                  "to-auth-site overflow-hidden leading-[1.333] whitespace-pre",
                  typedClassName,
                )}
              >
                {typed}
              </span>
            </span>
            <ButtonIcon
              aria-label={LANDING_COPY.findLeadsLabel}
              size="marketing-headline"
              type="submit"
              variant="marketing-solid"
            >
              <ArrowRightIcon strokeWidth={2} />
            </ButtonIcon>
          </form>
          {isPhone ? message : null}
          <span aria-hidden="true" className="sm:justify-self-start">
            {headline.end}
          </span>
        </div>
      </div>

      <Text
        className={cn(
          "mt-8 max-w-172 text-base/6 tracking-snug text-balance text-landing-fg-sky",
          "sm:text-lg/6.75",
        )}
      >
        {LANDING_HERO.description}
      </Text>

      <div
        className={cn(
          "mt-4 flex min-h-6 max-w-full items-center justify-center gap-6 text-row/5.25 font-medium",
          "sm:mt-6 sm:w-[calc(var(--text-landing-hero)*8.6)] sm:min-w-max sm:px-3",
          note === undefined && rowMessage === null ? "" : "sm:justify-between",
        )}
      >
        {rowMessage ??
          (note === undefined ? null : (
            <Text as="span" className="text-row/5.25 font-medium text-landing-fg-sky">
              {note}
            </Text>
          ))}
        {children}
      </div>
    </>
  );
}
