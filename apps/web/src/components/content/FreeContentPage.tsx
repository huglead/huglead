"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Button, Presence } from "@huglead/ui";
import { useRef, useState } from "react";
import { useContentReturn } from "../../hooks/useContentReturn";
import { useNews } from "../../hooks/useNews";
import { usePostDesk } from "../../hooks/usePostDesk";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { type ActiveContent, CONTENT_NETWORKS } from "../../lib/content-accounts";
import { draftsOf } from "../../lib/content-posts";
import { frontPageOf, storyWithId } from "../../lib/news";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { AccountSection } from "../account/AccountSection";
import { SectionPanel } from "../account/SectionPanel";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { Note } from "../Note";
import { AppPage } from "../shell/AppPage";
import { ContentAccountList } from "./ContentAccountList";
import { ContentAccountsButton } from "./ContentAccountsButton";
import { ContentAccountsDialog } from "./ContentAccountsDialog";
import { ContentGate } from "./ContentGate";
import { Drafts, DraftsSkeleton } from "./Drafts";
import { FreeContentEmptyState } from "./FreeContentEmptyState";
import { FreeContentSkeleton } from "./FreeContentSkeleton";
import { PostDialog } from "./PostDialog";

interface FreeContentProps {
  content: ActiveContent;
  hasReturned: boolean;
  returnedStoryId: string | null;
  returnProblem: string | null;
}

function FreeContent({
  content,
  hasReturned,
  returnedStoryId,
  returnProblem,
}: Readonly<FreeContentProps>) {
  const { id: organizationId, slug } = useActiveOrganization();
  const desk = usePostDesk(content, "freeContent");
  const { opened, posts, reloadPosts } = desk;
  const pageRef = useRef<HTMLDivElement>(null);
  const hasAccount = content.accounts.length > 0;
  const drafts = posts === undefined ? null : draftsOf(posts);
  const draftCount = drafts?.length ?? content.draftCount;
  const hasDrafts = draftCount > 0;
  const [isAccountsOpen, setIsAccountsOpen] = useState(hasReturned && (hasAccount || hasDrafts));
  const [problem, setProblem] = useState(returnProblem);
  const [askedStoryId, setAskedStoryId] = useState(returnedStoryId);
  const isFirstPost = posts?.length === 0;
  const { data: news } = useNews(organizationId, {
    enabled: isAccountsOpen && (askedStoryId !== null || isFirstPost),
  });
  const waitingStory = desk.waitingStory ?? storyWithId(askedStoryId, news?.stories);
  const isAccountsShown = isAccountsOpen || desk.waitingStory !== null;

  const closeAccounts = () => {
    setIsAccountsOpen(false);
    setProblem(null);
    setAskedStoryId(null);
    desk.stopWaiting();
  };

  const generate = (story: NewsStoryDto) => {
    closeAccounts();
    desk.generate(story);
  };

  useReturnFocus(pageRef, opened !== null || isAccountsShown);

  const accountsButton = hasAccount ? (
    <ContentAccountsButton accounts={content.accounts} onClick={() => setIsAccountsOpen(true)} />
  ) : null;

  return (
    <AppPage
      action={hasDrafts ? null : accountsButton}
      capped={!hasDrafts}
      title="Free content"
      toolbar={
        hasDrafts ? (
          <div className="flex items-center justify-end gap-2">
            {accountsButton}
            <Button href={routes.organizationNews(slug)}>
              <PlusIcon />
              New post
            </Button>
          </div>
        ) : null
      }
    >
      <div className="outline-none" ref={pageRef} tabIndex={-1}>
        {hasDrafts && !hasAccount ? (
          <Note
            action={
              <Button
                color="neutral"
                onClick={() => setIsAccountsOpen(true)}
                size="sm"
                variant="outline"
              >
                Connect an account
              </Button>
            }
            className="mb-3.5 max-w-400"
            tone="warning"
          >
            No account is connected.
          </Note>
        ) : null}

        {hasDrafts ? (
          <div className="max-w-400">
            {drafts === null ? (
              reloadPosts === null ? (
                <DraftsSkeleton count={draftCount} />
              ) : (
                <LoadErrorRetry message="We couldn't load your drafts." onRetry={reloadPosts} />
              )
            ) : (
              <Drafts drafts={drafts} onOpen={desk.open} />
            )}
          </div>
        ) : hasAccount ? (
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
                storyId={askedStoryId ?? undefined}
              />
            </AccountSection>
          </SectionPanel>
        )}
      </div>

      <Presence>
        {opened === null ? null : <PostDialog content={content} desk={desk} opened={opened} />}
      </Presence>
      <Presence>
        {isAccountsShown ? (
          <ContentAccountsDialog
            content={content}
            firstStory={isFirstPost ? (frontPageOf(news?.stories ?? [])?.lead ?? null) : null}
            onClose={closeAccounts}
            onGenerate={generate}
            problem={problem}
            waitingStory={waitingStory}
          />
        ) : null}
      </Presence>
    </AppPage>
  );
}

export function FreeContentPage() {
  const organization = useActiveOrganization();
  const { hasReturned, isConfirming, problem, storyId } = useContentReturn(organization.id);

  return (
    <ContentGate
      capped
      isWaiting={isConfirming}
      skeleton={<FreeContentSkeleton rowCount={CONTENT_NETWORKS.length} />}
    >
      {(content) => (
        <FreeContent
          content={content}
          hasReturned={hasReturned}
          returnedStoryId={storyId}
          returnProblem={problem}
        />
      )}
    </ContentGate>
  );
}
