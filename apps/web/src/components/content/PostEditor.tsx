"use client";

import type { ContentNetwork, ContentPostDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { NOT_SAVED, usePostText } from "../../hooks/usePostText";
import { useSendVersionAgain } from "../../hooks/useSendVersionAgain";
import { type ActiveContent, isSignedOut } from "../../lib/content-accounts";
import { firstToShow, hasReadyVersion } from "../../lib/content-posts";
import { postingProblem, postOutcome, wasNotSent } from "../../lib/content-sending";
import { finishSaves } from "../../lib/unsaved-changes";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { AutosaveStatus } from "../forms/AutosaveStatus";
import { POST_BAR_CLASS, POST_BODY_CLASS, POST_SIDE_CLASS } from "./post-layout.constant";
import { DraftFoot, OutcomeChip, SentFoot } from "./PostFoot";
import { PostNetworks } from "./PostNetworks";
import { PostVersion } from "./PostVersion";

interface PostEditorProps {
  content: ActiveContent;
  isFresh: boolean;
  onDiscard: () => void;
  onPick: (network: ContentNetwork) => void;
  onPost: (from: DOMRect | null) => void;
  picked: ContentNetwork | null;
  post: ContentPostDto;
  stepper: ReactNode;
}

export function PostEditor({
  content,
  isFresh,
  onDiscard,
  onPick,
  onPost,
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
  const outcome = postOutcome(post);
  const isOut = post.status === "out";
  const shown =
    post.versions.find(({ network }) => network === (picked ?? first)) ?? post.versions[0];
  const isFailing = texts.linkedin.isFailing || texts.x.isFailing;

  const sendSaved = async (networks: readonly ContentNetwork[], send: () => void) => {
    const problem = postingProblem(
      post.versions
        .filter(({ network }) => networks.includes(network))
        .map((version) => ({ ...version, text: texts[version.network].value })),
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
      toast.error("Your last change isn't saved yet, so the post didn't go out. Try again.");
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
      {isOut ? (
        <SentFoot
          isStarting={isSaving || isStarting}
          mayTryAgain={
            shown?.failure !== "signed_out" || !isSignedOut(content.accounts, shown.network)
          }
          onDiscard={wasNotSent(post) ? onDiscard : null}
          onTryAgain={() => {
            if (shown !== undefined) {
              void sendSaved([shown.network], () => sendAgain(shown.network));
            }
          }}
          outcome={outcome}
          postedAt={post.scheduledAt}
          version={shown}
        />
      ) : (
        <DraftFoot
          isSaving={isSaving}
          mayPost={content.isOn && content.accounts.length > 0 && hasReadyVersion(post)}
          onDiscard={onDiscard}
          onPost={() =>
            void sendSaved(["linkedin", "x"], () =>
              onPost(bodyRef.current?.getBoundingClientRect() ?? null),
            )
          }
          outcome={outcome}
        />
      )}
    </div>
  );
}
