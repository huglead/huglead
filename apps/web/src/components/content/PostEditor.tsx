"use client";

import type { ContentNetwork, ContentPostDto, ContentVersionDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { useFormatNow } from "../../hooks/useNowTick";
import type { PostDesk } from "../../hooks/usePostDesk";
import { NOT_SAVED, usePostText } from "../../hooks/usePostText";
import { useSendVersionAgain } from "../../hooks/useSendVersionAgain";
import { type ActiveContent, isSignedOut } from "../../lib/content-accounts";
import { firstToShow, hasReadyVersion } from "../../lib/content-posts";
import { postingProblem, postOutcome, wasNotSent } from "../../lib/content-sending";
import { finishSaves } from "../../lib/unsaved-changes";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { AutosaveStatus } from "../forms/AutosaveStatus";
import { POST_BAR_CLASS, POST_BODY_CLASS, POST_SIDE_CLASS } from "./post-layout.constant";
import { OutcomeChip, SentFoot } from "./PostFoot";
import { PostNetworks } from "./PostNetworks";
import { PostVersion } from "./PostVersion";
import { UnsentFoot } from "./UnsentFoot";

interface PostEditorProps {
  content: ActiveContent;
  desk: PostDesk;
  isFresh: boolean;
  onPick: (network: ContentNetwork) => void;
  picked: ContentNetwork | null;
  post: ContentPostDto;
  stepper: ReactNode;
}

export function PostEditor({
  content,
  desk,
  isFresh,
  onPick,
  picked,
  post,
  stepper,
}: Readonly<PostEditorProps>) {
  const { id: organizationId } = useActiveOrganization();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [first] = useState(() => firstToShow(post.versions));
  const [isSaving, setIsSaving] = useState(false);
  const texts = { linkedin: usePostText(post, "linkedin"), x: usePostText(post, "x") };
  const { isPending: isStarting, mutate: sendAgain } = useSendVersionAgain(organizationId, post.id);
  const now = new Date(useFormatNow());
  const outcome = postOutcome(post);
  const shown =
    post.versions.find(({ network }) => network === (picked ?? first)) ?? post.versions[0];
  const isFailing = texts.linkedin.isFailing || texts.x.isFailing;
  const mayPost =
    content.isOn &&
    post.versions.some(
      ({ network, state }) =>
        state === "ready" && content.accounts.some((account) => account.network === network),
    );
  const whereItIs = () => bodyRef.current?.getBoundingClientRect() ?? null;
  const discard = () => desk.discard(post.id);

  const sendSaved = async (
    versions: readonly ContentVersionDto[],
    outcomeWithout: string,
    send: () => void,
  ) => {
    const problem = postingProblem(
      versions.map((version) => ({ ...version, text: texts[version.network].value })),
    );

    if (problem !== null) {
      onPick(problem.network);
      toast.error(problem.line);
      return;
    }

    setIsSaving(true);
    const isSaved = await finishSaves();
    setIsSaving(false);

    if (isSaved) {
      send();
    } else {
      toast.error(`Your last change isn't saved yet, so the post ${outcomeWithout}. Try again.`);
    }
  };

  return (
    <div className={POST_SIDE_CLASS}>
      <header className={POST_BAR_CLASS}>
        <PostNetworks onPick={onPick} shown={shown?.network ?? null} versions={post.versions} />
        {isFailing ? (
          <Text className="text-dense/4.5 text-danger" role="alert">
            {NOT_SAVED}
          </Text>
        ) : (
          <AutosaveStatus status={shown === undefined ? "idle" : texts[shown.network].status} />
        )}
        <OutcomeChip className="max-lg:hidden" outcome={outcome} />
        {stepper}
      </header>
      <div className={POST_BODY_CLASS} ref={bodyRef}>
        {shown === undefined ? null : (
          <PostVersion
            content={content}
            goesOutWithout={hasReadyVersion(post)}
            isFresh={isFresh}
            key={shown.network}
            post={post}
            text={texts[shown.network]}
            version={shown}
          />
        )}
      </div>
      {post.status === "out" ? (
        <SentFoot
          isStarting={isSaving || isStarting}
          mayTryAgain={
            content.isOn &&
            (shown?.failure !== "signed_out" || !isSignedOut(content.accounts, shown.network))
          }
          onDiscard={wasNotSent(post) ? discard : null}
          onTryAgain={() => {
            if (shown !== undefined) {
              void sendSaved([shown], "didn't go out", () => sendAgain(shown.network));
            }
          }}
          outcome={outcome}
          postedAt={post.scheduledAt}
          version={shown}
        />
      ) : (
        <UnsentFoot
          at={desk.timeOf(post, now)}
          isSaving={isSaving}
          mayPost={mayPost}
          now={now}
          onChangeTime={(at, onSettled) => desk.changeTime(post, at, onSettled)}
          onDiscard={discard}
          onPost={() =>
            void sendSaved(post.versions, "didn't go out", () => desk.publish(post.id, whereItIs()))
          }
          onSchedule={() =>
            void sendSaved(post.versions, "wasn't scheduled", () =>
              desk.schedule(post, whereItIs()),
            )
          }
          onUnschedule={() => desk.unschedule(post)}
          postId={post.id}
          posts={desk.posts ?? []}
          status={post.status}
        />
      )}
    </div>
  );
}
