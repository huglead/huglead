"use client";

import { ArrowRightIcon } from "@heroicons/react/24/outline";
import { authQueryParams, routes } from "@huglead/shared/constants";
import { Button, cn, PlainInput, Text } from "@huglead/ui";
import { type ReactNode, useId } from "react";
import { LANDING_COPY, LANDING_HERO } from "../../content/marketing-copy";
import { useWebsiteField, WEBSITE_FIELD_ID } from "../../hooks/useWebsiteField";

interface LandingWebsiteFormProps {
  children: ReactNode;
  note?: string;
}

const typedClassName = cn("text-xl tracking-snug");

const rowTextClassName = cn(
  "text-row/5.25 font-medium text-balance text-white [text-box:trim-both_cap_alphabetic]",
);

const calmRingClassName = cn(
  "inset-ring-landing-field-line has-[input:focus]:ring-5 has-[input:focus]:ring-white/35",
);

const problemRingClassName = cn("ring-4 ring-danger/40 inset-ring-danger sm:ring-6");

export function LandingWebsiteForm({ children, note }: Readonly<LandingWebsiteFormProps>) {
  const { inputRef, problem, readTyped, submit, typed } = useWebsiteField();
  const problemId = useId();

  return (
    <>
      <form
        action={routes.signup}
        className={cn(
          "mt-9 flex w-full max-w-160 flex-col gap-2 rounded-landing-tile bg-bg-control p-2",
          "shadow-modal inset-ring to-auth-field transition-shadow duration-150 ease-quick",
          "sm:flex-row sm:items-center sm:p-2.5 sm:pl-6",
          problem === undefined ? calmRingClassName : problemRingClassName,
        )}
        method="get"
        onSubmit={submit}
      >
        <span className="relative flex h-14 min-w-0 items-center text-left sm:flex-1">
          <PlainInput
            aria-describedby={problem === undefined ? undefined : problemId}
            aria-invalid={problem !== undefined}
            aria-label={LANDING_HERO.websiteLabel}
            autoCapitalize="none"
            autoComplete="url"
            autoCorrect="off"
            className={cn("h-full scroll-mt-[100vh] to-auth-typed max-sm:px-3", typedClassName)}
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
              typedClassName,
              "pointer-events-none invisible absolute left-3 max-w-[calc(100%-1.5rem)]",
              "to-auth-site overflow-hidden leading-[1.333] whitespace-pre sm:left-0 sm:max-w-full",
            )}
          >
            {typed}
          </span>
        </span>
        <Button size="marketing-lg" type="submit" variant="marketing">
          {LANDING_COPY.findLeadsLabel}
          <ArrowRightIcon strokeWidth={2} />
        </Button>
      </form>

      <div
        className={cn(
          "landing-shade-row mt-4 flex min-h-6 max-w-160 items-center gap-4 px-3",
          note === undefined && problem === undefined
            ? "max-sm:hidden"
            : "sm:w-full sm:justify-between sm:text-left",
        )}
      >
        {problem === undefined ? null : (
          <Text as="span" className={rowTextClassName} id={problemId} role="alert">
            {problem === "empty" ? LANDING_HERO.emptyWebsite : LANDING_HERO.invalidWebsite}
          </Text>
        )}
        {problem === undefined && note !== undefined ? (
          <Text as="span" className={rowTextClassName}>
            {note}
          </Text>
        ) : null}
        {children}
      </div>
    </>
  );
}
