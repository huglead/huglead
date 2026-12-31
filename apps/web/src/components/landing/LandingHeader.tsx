"use client";

import { launchStage, routes } from "@huglead/shared/constants";
import { Button, cn, Link, Wordmark } from "@huglead/ui";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { LANDING_COPY } from "../../content/marketing-copy";
import { useScrolledPast } from "../../hooks/useScrolledPast";
import { analyticsCtaAttributes, type AnalyticsCtaAttributes } from "../../lib/analytics-cta";
import { BetaTag } from "../beta/BetaTag";
import { SharedLogo } from "../layouts/SharedLogo";
import { HOME_LINK_LABEL, SITE_PRIMARY_LINKS } from "../layouts/site-nav.constant";
import { SiteNavLinkItem } from "../layouts/SiteNavLinkItem";
import { TO_AUTH } from "../layouts/to-auth.constant";
import { VisitorSwitch } from "../layouts/VisitorSwitch";
import { LandingHeaderGlass } from "./LandingHeaderGlass";
import { LandingHeaderMenu } from "./LandingHeaderMenu";

interface LandingHeaderProps {
  stars: ReactNode;
}

const BAR_AFTER_PX = 80;
const PHONE_HEADER_QUERY = "(width < 64rem)";

const TOP_PART = "top";
const PHONE_BAR_PART = "phone-bar";

const linkFocusClassName = cn(
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white",
);

const barLinkFocusClassName = cn(
  "group-data-bar/header:focus-visible:outline-3",
  "group-data-bar/header:focus-visible:outline-landing-focus",
);

const textLinkClassName = cn("rounded-sm text-row/5.25 font-medium", linkFocusClassName);

const travelClassName = cn("delay-(--move-delay) duration-(--move-time) ease-travel");

const inkClassName = cn(
  "[transition:background-color_300ms_var(--ease-quick)_var(--move-delay),box-shadow_300ms_var(--ease-quick)_var(--move-delay),color_300ms_var(--ease-quick)_var(--move-delay),height_var(--move-time)_var(--ease-travel)_var(--move-delay),scale_var(--move-time)_var(--ease-travel)_var(--move-delay),translate_var(--move-time)_var(--ease-travel)_var(--move-delay)]",
  "text-white group-data-bar/header:text-fg",
);

const topPartClassName = cn(
  "[transition:opacity_150ms_var(--ease-quick)_var(--fade-delay),visibility_150ms_linear_var(--fade-delay)]",
  "group-data-bar/header:invisible group-data-bar/header:opacity-0",
);

const phoneBarPartClassName = cn(
  "[transition:opacity_300ms_var(--ease-quick)_var(--move-delay),visibility_300ms_linear_var(--move-delay)]",
  "max-lg:invisible max-lg:opacity-0",
  "max-lg:group-data-bar/header:visible max-lg:group-data-bar/header:opacity-100",
);

function isPhoneHeader(): boolean {
  return window.matchMedia(PHONE_HEADER_QUERY).matches;
}

export function LandingHeader({ stars }: Readonly<LandingHeaderProps>) {
  const isBar = useScrolledPast(BAR_AFTER_PX);
  const [hasMoved, setHasMoved] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const homeRef = useRef<HTMLAnchorElement>(null);

  if (isBar && !hasMoved) {
    setHasMoved(true);
  }

  useLayoutEffect(() => {
    const leavingPart = isBar ? TOP_PART : PHONE_BAR_PART;
    const focused = document.activeElement;

    if (
      navRef.current?.contains(focused) === true &&
      focused?.closest(`[data-header-part=${leavingPart}]`) &&
      (isBar || isPhoneHeader())
    ) {
      homeRef.current?.focus({ preventScroll: true });
    }
  }, [isBar]);

  return (
    <header className="@container pointer-events-none fixed inset-x-0 top-0 z-40 noscript:absolute">
      <nav
        aria-label="Primary"
        className={cn(
          "group/header pointer-events-auto mx-auto flex items-center",
          "mt-3 h-14 w-[min(350px,100%-20px)] pl-5 max-[22.5rem]:pl-3.5 sm:mt-4 sm:w-104.5",
          "[--bar-side:max(10px,50cqw-175px)] sm:[--bar-side:calc(50cqw_-_--spacing(52.25))]",
          "[--top-side:0px] lg:[--top-side:--spacing(10)]",
          "xl:[--top-side:calc(50cqw_-_--spacing(150))]",
          "[--slide:calc(var(--bar-side)-var(--top-side))]",
          "[--rise:--spacing(2)] sm:[--rise:--spacing(3)] lg:[--rise:--spacing(2)]",
          "[--fade-delay:300ms] [--move-delay:0ms]",
          "data-bar:[--fade-delay:0ms] data-bar:[--move-delay:150ms]",
          "[--move-time:0ms] data-moved:[--move-time:300ms]",
        )}
        data-bar={isBar ? "" : undefined}
        data-moved={hasMoved ? "" : undefined}
        ref={navRef}
      >
        <LandingHeaderGlass />

        <SharedLogo>
          <Link
            aria-label={HOME_LINK_LABEL}
            className={cn(
              travelClassName,
              "relative flex shrink-0 items-center gap-2 rounded-chip transition-[translate] max-sm:-mr-4",
              "-translate-x-(--slide) -translate-y-(--rise)",
              "max-[22.5rem]:-translate-x-[calc(var(--slide)_-_--spacing(1.5))]",
              "lg:-translate-x-[calc(var(--slide)_+_--spacing(5))]",
              "group-data-bar/header:translate-none",
              linkFocusClassName,
              barLinkFocusClassName,
            )}
            href={routes.home}
            ref={homeRef}
          >
            <Wordmark className={cn(inkClassName, "h-8 group-data-bar/header:h-6")} />
            <BetaTag
              className={cn(
                inkClassName,
                "origin-left group-data-bar/header:scale-86 group-data-bar/header:bg-accent-tint",
                "group-data-bar/header:text-accent-ink group-data-bar/header:inset-ring-transparent",
                "max-[23.4375rem]:group-not-data-bar/header:hidden max-[22.5rem]:hidden",
              )}
              color="scene"
            />
          </Link>
        </SharedLogo>

        <ul
          className={cn(
            topPartClassName,
            "absolute top-0 flex h-18 items-center gap-8 max-lg:hidden",
            launchStage === "beta"
              ? "left-[calc(var(--top-side)_+_--spacing(49))]"
              : "left-[calc(var(--top-side)_+_--spacing(40))]",
          )}
          data-header-part={TOP_PART}
        >
          {SITE_PRIMARY_LINKS.map((link) => (
            <SiteNavLinkItem
              className={cn(textLinkClassName, "text-white")}
              currentPath={undefined}
              key={link.href}
              link={link}
            />
          ))}
        </ul>

        <div className="ml-auto flex items-center">
          <div className="relative">
            <div
              className={cn(
                topPartClassName,
                "absolute top-1/2 right-0 max-sm:hidden lg:right-full lg:mr-6",
                "translate-x-[calc(var(--slide)_-_--spacing(11.25))]",
                "-translate-y-[calc(50%_+_var(--rise))]",
                "lg:translate-x-[calc(var(--slide)_+_--spacing(6.25))]",
              )}
              data-header-part={TOP_PART}
            >
              {stars}
            </div>

            <div className={phoneBarPartClassName} data-header-part={PHONE_BAR_PART}>
              <VisitorSwitch
                signedIn={null}
                signedOut={
                  <span
                    className={cn(
                      inkClassName,
                      "relative mr-4.5 flex max-[23.125rem]:mr-2 sm:mr-6",
                      "translate-x-(--slide) -translate-y-(--rise)",
                      "lg:translate-x-[calc(var(--slide)_+_--spacing(6.25))]",
                      "group-data-bar/header:translate-none",
                    )}
                  >
                    <Link
                      className={cn(
                        textLinkClassName,
                        barLinkFocusClassName,
                        "text-inherit group-data-bar/header:hover:text-accent",
                        "group-data-bar/header:hover:no-underline",
                        "hover:transition-colors hover:duration-150 hover:ease-quick",
                      )}
                      href={routes.login}
                      transitionTypes={TO_AUTH}
                    >
                      {LANDING_COPY.loginLabel}
                    </Link>
                  </span>
                }
              />
            </div>
          </div>

          <VisitorSwitch
            signedIn={<LandingHeaderButton href={routes.dashboard} label="Dashboard" />}
            signedOut={
              <LandingHeaderButton
                ctaAttributes={analyticsCtaAttributes({
                  cta: "sign_up",
                  location: "landing_header",
                })}
                href={routes.signup}
                label={LANDING_COPY.signupLabel}
                transitionTypes={TO_AUTH}
              />
            }
          />
        </div>

        <div
          className={cn(topPartClassName, "absolute top-2.5 right-2.5 lg:hidden")}
          data-header-part={TOP_PART}
        >
          <LandingHeaderMenu closed={isBar} />
        </div>
      </nav>
    </header>
  );
}

interface LandingHeaderButtonProps {
  ctaAttributes?: AnalyticsCtaAttributes;
  href: string;
  label: string;
  transitionTypes?: string[];
}

function LandingHeaderButton({
  ctaAttributes,
  href,
  label,
  transitionTypes,
}: Readonly<LandingHeaderButtonProps>) {
  return (
    <span
      className={cn(
        travelClassName,
        "relative flex h-14 items-center rounded-r-landing-panel transition-[translate]",
        "pr-(--right) pl-(--left) [--left:--spacing(2)] [--right:--spacing(2.25)]",
        "max-[22.5rem]:[--left:--spacing(0.5)] max-[22.5rem]:[--right:--spacing(0.75)]",
        "sm:[--left:--spacing(3)] sm:[--right:--spacing(3.25)]",
        "translate-x-[calc(var(--slide)_+_var(--right)_-_--spacing(15.5))] -translate-y-(--rise)",
        "lg:translate-x-[calc(var(--slide)_+_var(--right))]",
        "group-data-bar/header:translate-none",
        "group-data-bar/header:has-focus-visible:outline-3",
        "group-data-bar/header:has-focus-visible:outline-landing-focus",
      )}
    >
      <Button
        className="static isolate group-data-bar/header:focus-visible:outline-none"
        href={href}
        size="marketing-sm"
        transitionTypes={transitionTypes}
        variant="marketing-night"
        {...ctaAttributes}
      >
        <span
          aria-hidden="true"
          className={cn(
            travelClassName,
            "absolute inset-0 -z-1 rounded-r-landing-panel bg-inherit shadow-landing-cta-bar",
            "transition-[clip-path] [--edge:--spacing(2.25)] lg:[--edge:--spacing(2.75)]",
            "[clip-path:inset(var(--edge)_calc(var(--right)_+_1px)_var(--edge)_calc(var(--left)_+_1px)_round_var(--radius-landing-button-sm))]",
            "group-data-bar/header:[clip-path:inset(-1px_round_0_var(--radius-landing-panel)_var(--radius-landing-panel)_0)]",
          )}
        />
        <span
          className={cn(
            travelClassName,
            "transition-[scale] [text-box:trim-both_cap_alphabetic]",
            "group-data-bar/header:scale-[calc(15/14)]",
          )}
        >
          {label}
        </span>
      </Button>
    </span>
  );
}
