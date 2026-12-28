"use client";

import { ArrowPathIcon } from "@heroicons/react/24/outline";
import { emails, routes } from "@huglead/shared/constants";
import { Button, Link, Logo } from "@huglead/ui";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { marketingInlineLinkClassName } from "../components/marketing/marketing-type.constant";
import { PageMessage } from "../components/PageMessage";
import { useThemeSync } from "../hooks/useTheme";
import { brandName } from "../lib/brand";
import { reportError } from "../lib/error-reporting";
import { claimStaleBuildReload } from "../lib/stale-build-reload";
import { geistSans } from "./fonts";
import "./globals.css";

const HEADING = "Something went wrong";

const SYSTEM_THEME_PATHS: readonly string[] = [routes.home, routes.homeOld];

interface GlobalErrorProps {
  error: Error & { digest?: string };
}

export default function GlobalError({ error }: Readonly<GlobalErrorProps>) {
  const followsSystem = SYSTEM_THEME_PATHS.includes(usePathname());

  useThemeSync();

  useEffect(() => {
    reportError(error, { extra: { digest: error.digest } });

    if (claimStaleBuildReload(error)) {
      window.location.reload();
    }
  }, [error]);

  return (
    <html className={geistSans.variable} lang="en">
      <body>
        {followsSystem ? <meta content="light dark" name="color-scheme" /> : null}
        <title>{`${HEADING} · ${brandName}`}</title>

        <main className="flex min-h-dvh flex-col px-5">
          <PageMessage
            actions={
              <Button onClick={() => window.location.reload()} size="lg">
                <ArrowPathIcon aria-hidden="true" />
                Reload the page
              </Button>
            }
            heading={HEADING}
            picture={<Logo className="-my-3.5 size-37.5 text-glass/80" />}
          >
            This page ran into a problem. Reload it, and if it keeps happening, email{" "}
            <Link className={marketingInlineLinkClassName} href={`mailto:${emails.support}`}>
              {emails.support}
            </Link>
            .
          </PageMessage>
        </main>
      </body>
    </html>
  );
}
