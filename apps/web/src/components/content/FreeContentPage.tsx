"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { contentNetworks, routes } from "@huglead/shared/constants";
import type { ContentPostSummaryDto, NewsStoryDto } from "@huglead/shared/dtos";
import { Button, Presence } from "@huglead/ui";
import { useRef, useState } from "react";
import { useStore } from "zustand";
import { useContentReturn } from "../../hooks/useContentReturn";
import { useNews } from "../../hooks/useNews";
import { usePostDesk } from "../../hooks/usePostDesk";
import { usePostReturn } from "../../hooks/usePostReturn";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import type { ActiveContent } from "../../lib/content-accounts";
import { calendarOf } from "../../lib/content-calendar";
import { draftsOf } from "../../lib/content-posts";
import { isGoingNowhere } from "../../lib/content-sending";
import { frontPageOf, storyWithId } from "../../lib/news";
import { postLandingStore } from "../../lib/post-landing";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { AccountSection } from "../account/AccountSection";
import { SectionPanel } from "../account/SectionPanel";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { AppPage } from "../shell/AppPage";
import { ContentAccountList } from "./ContentAccountList";
import { ContentAccountsButton } from "./ContentAccountsButton";
import { ContentAccountsDialog } from "./ContentAccountsDialog";
import { ContentGate } from "./ContentGate";
import { ContentNote } from "./ContentNote";
import { ContentSwitch } from "./ContentSwitch";
import { Drafts, DraftsSkeleton } from "./Drafts";
import { FreeContentEmptyState } from "./FreeContentEmptyState";
import { FreeContentSkeleton } from "./FreeContentSkeleton";
import { PostCalendar, PostCalendarSkeleton } from "./PostCalendar";
import { PostDialog } from "./PostDialog";

interface NewPostButtonProps {
  isOn: boolean;
  organizationSlug: string;
}

function NewPostButton({ isOn, organizationSlug }: Readonly<NewPostButtonProps>) {
  const label = (
    <>
      <PlusIcon />
      New post
    </>
  );

  return isOn ? (
    <Button href={routes.organizationNews(organizationSlug)}>{label}</Button>
  ) : (
    <Button disabled>{label}</Button>
  );
}

interface PostsProps {
  content: ActiveContent;
  onOpen: (postId: string) => void;
  posts: readonly ContentPostSummaryDto[] | undefined;
  reload: (() => void) | null;
  shownPostId: string | null;
}

function Posts({ content, onOpen, posts, reload, shownPostId }: Readonly<PostsProps>) {
  if (posts === undefined) {
    return reload === null ? (
      <div className="flex max-w-400 flex-col gap-7">
        {content.draftCount > 0 ? <DraftsSkeleton count={content.draftCount} /> : null}
        <PostCalendarSkeleton />
      </div>
    ) : (
      <LoadErrorRetry message="We couldn't load your posts." onRetry={reload} />
    );
  }

  const drafts = draftsOf(posts);

  return (
    <div className="flex max-w-400 flex-col gap-7">
      {drafts.length > 0 ? <Drafts drafts={drafts} onOpen={onOpen} /> : null}
      <PostCalendar
        isWaiting={(post) => isGoingNowhere(post, content)}
        onOpen={onOpen}
        posts={calendarOf(posts)}
        shownPostId={shownPostId}
      />
    </div>
  );
}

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
  const landing = useStore(postLandingStore, (state) => state.landing);
  const landed = posts?.find(({ id, status }) => id === landing?.postId && status !== "draft");
  const hasPosts = posts === undefined ? hasAccount || content.draftCount > 0 : posts.length > 0;
  const [isAccountsOpen, setIsAccountsOpen] = useState(
    hasReturned && (hasAccount || content.draftCount > 0),
  );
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
  usePostReturn({
    landing: landed === undefined ? null : landing,
    openedId: opened?.id ?? null,
    region: pageRef,
  });

  const isInUse = hasPosts || hasAccount;

  return (
    <AppPage
      capped={!hasPosts}
      title="Social posts"
      toolbar={
        isInUse ? (
          <div className="flex items-center gap-2">
            <ContentSwitch isOn={content.isOn} />
            {hasAccount ? (
              <ContentAccountsButton
                accounts={content.accounts}
                onClick={() => setIsAccountsOpen(true)}
              />
            ) : null}
            {hasPosts ? <NewPostButton isOn={content.isOn} organizationSlug={slug} /> : null}
          </div>
        ) : null
      }
    >
      <div className="outline-none" ref={pageRef} tabIndex={-1}>
        {isInUse || !content.isOn ? (
          <ContentNote
            content={content}
            hasTurnOn={!isInUse}
            onConnect={() => setIsAccountsOpen(true)}
          />
        ) : null}

        {hasPosts ? (
          <Posts
            content={content}
            onOpen={desk.open}
            posts={posts}
            reload={reloadPosts}
            shownPostId={landed?.id ?? opened?.id ?? null}
          />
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
      skeleton={<FreeContentSkeleton rowCount={contentNetworks.length} />}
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
