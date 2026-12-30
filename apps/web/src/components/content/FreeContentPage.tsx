"use client";

import { Presence } from "@huglead/ui";
import { useState } from "react";
import { useContentReturn } from "../../hooks/useContentReturn";
import { type ActiveContent, CONTENT_NETWORKS } from "../../lib/content-accounts";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { AccountSection } from "../account/AccountSection";
import { SectionPanel } from "../account/SectionPanel";
import { AppPage } from "../shell/AppPage";
import { ContentAccountList } from "./ContentAccountList";
import { ContentAccountsButton } from "./ContentAccountsButton";
import { ContentAccountsDialog } from "./ContentAccountsDialog";
import { ContentGate } from "./ContentGate";
import { FreeContentEmptyState } from "./FreeContentEmptyState";
import { FreeContentSkeleton } from "./FreeContentSkeleton";

interface FreeContentProps {
  content: ActiveContent;
  hasReturned: boolean;
  returnProblem: string | null;
}

function FreeContent({ content, hasReturned, returnProblem }: Readonly<FreeContentProps>) {
  const { id: organizationId, slug } = useActiveOrganization();
  const hasAccount = content.accounts.length > 0;
  const [isAccountsOpen, setIsAccountsOpen] = useState(hasReturned && hasAccount);
  const [problem, setProblem] = useState(returnProblem);

  const closeAccounts = () => {
    setIsAccountsOpen(false);
    setProblem(null);
  };

  return (
    <AppPage
      action={
        hasAccount ? (
          <ContentAccountsButton
            accounts={content.accounts}
            onClick={() => setIsAccountsOpen(true)}
          />
        ) : null
      }
      capped
      title="Free content"
    >
      {hasAccount ? (
        <FreeContentEmptyState organizationSlug={slug} />
      ) : (
        <SectionPanel>
          <AccountSection
            description="Then pick a news story and get a post for it."
            title="Connect an account to post from"
          >
            <ContentAccountList
              content={content}
              organizationId={organizationId}
              problem={problem}
            />
          </AccountSection>
        </SectionPanel>
      )}

      <Presence>
        {isAccountsOpen ? (
          <ContentAccountsDialog
            content={content}
            onClose={closeAccounts}
            organizationId={organizationId}
            problem={problem}
          />
        ) : null}
      </Presence>
    </AppPage>
  );
}

export function FreeContentPage() {
  const organization = useActiveOrganization();
  const { hasReturned, isConfirming, problem } = useContentReturn(organization.id);

  return (
    <ContentGate
      capped
      isWaiting={isConfirming}
      skeleton={<FreeContentSkeleton rowCount={CONTENT_NETWORKS.length} />}
    >
      {(content) => (
        <FreeContent content={content} hasReturned={hasReturned} returnProblem={problem} />
      )}
    </ContentGate>
  );
}
