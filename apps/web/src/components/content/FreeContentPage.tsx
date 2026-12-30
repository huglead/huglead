"use client";

import type { ContentNetwork } from "@huglead/shared/dtos";
import { cn, InstagramLogo, LinkedInLogo, Text, XLogo } from "@huglead/ui";
import type { ReactNode } from "react";
import { AccountSection } from "../account/AccountSection";
import { SectionPanel } from "../account/SectionPanel";
import { AppPage } from "../shell/AppPage";
import { ContentGate } from "./ContentGate";
import { FreeContentSkeleton } from "./FreeContentSkeleton";

interface NetworkRow {
  label: string;
  logo: ReactNode;
  network: ContentNetwork;
}

const NETWORK_ROWS: readonly NetworkRow[] = [
  { label: "LinkedIn", logo: <LinkedInLogo className="size-4.75" />, network: "linkedin" },
  { label: "X", logo: <XLogo className="size-4.25" />, network: "x" },
  { label: "Instagram", logo: <InstagramLogo className="size-4.75" />, network: "instagram" },
];

export function FreeContentPage() {
  return (
    <ContentGate capped skeleton={<FreeContentSkeleton rowCount={NETWORK_ROWS.length} />}>
      <AppPage capped title="Free content">
        <SectionPanel>
          <AccountSection
            description="Then pick a news story and get a post for it."
            title="Connect an account to post from"
          >
            <ul className="flex flex-col gap-4">
              {NETWORK_ROWS.map(({ label, logo, network }) => (
                <li className="flex items-center gap-3 sm:gap-3.25" key={network}>
                  <span
                    className={cn(
                      "flex size-9.5 shrink-0 items-center justify-center rounded-note text-fg",
                      "inset-ring inset-ring-border",
                    )}
                  >
                    {logo}
                  </span>
                  <Text className="text-row/5 font-medium">{label}</Text>
                </li>
              ))}
            </ul>
            <Text className="text-fg-soft">
              Connecting isn&apos;t available yet. Huglead&apos;s AdaptlyPost key is missing.
            </Text>
          </AccountSection>
        </SectionPanel>
      </AppPage>
    </ContentGate>
  );
}
