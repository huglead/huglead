"use client";

import type { ContentNetwork, NewsStoryDto } from "@huglead/shared/dtos";
import { Modal, Text } from "@huglead/ui";
import { useId, useRef, useState } from "react";
import { useKeepElementFocus } from "../../hooks/useKeepElementFocus";
import type { OpenedPost, PostDesk } from "../../hooks/usePostDesk";
import { usePostKeys } from "../../hooks/usePostKeys";
import type { ActiveContent } from "../../lib/content-accounts";
import { hasReadyVersion, isBeingWritten } from "../../lib/content-posts";
import { DIALOG_WIDTH_POST } from "../dialog-width";
import { POST_HEIGHT, POST_SHEET_CLASS, POST_STORY_SIDE_CLASS } from "./post-layout.constant";
import { PostEditor } from "./PostEditor";
import type { VersionState } from "./PostNetworks";
import { PostPlaceholder } from "./PostPlaceholder";
import { PostStepper } from "./PostStepper";
import { PostStory } from "./PostStory";
import { PostWriting } from "./PostWriting";
import { StoryPosts } from "./StoryPosts";

interface PostDialogProps {
  content: ActiveContent;
  desk: PostDesk;
  opened: OpenedPost;
}

interface PostSheetProps extends PostDialogProps {
  onPick: (network: ContentNetwork | null) => void;
  picked: ContentNetwork | null;
  story: NewsStoryDto;
  titleId: string;
}

function PostSheet({
  content,
  desk,
  onPick,
  opened: { id, post },
  picked,
  story,
  titleId,
}: Readonly<PostSheetProps>) {
  const sheetRef = useRef<HTMLElement>(null);
  const nextRef = useKeepElementFocus<HTMLButtonElement>();
  const previousRef = useKeepElementFocus<HTMLButtonElement>();
  const [writtenHere, setWrittenHere] = useState<string | null>(null);
  const isWriting = post === null || (isBeingWritten(post) && !hasReadyVersion(post));
  const versions: readonly VersionState[] =
    post?.versions ?? content.accounts.map(({ network }) => ({ network, state: "writing" }));
  const storyPosts = (desk.posts ?? post?.storyPosts ?? []).filter(
    (one) => one.story.id === story.id,
  );
  const stepper = (
    <PostStepper
      neighbours={desk.neighbours}
      nextRef={nextRef}
      onClose={desk.close}
      onStep={desk.open}
      previousRef={previousRef}
    />
  );

  if (isWriting && id !== null && writtenHere !== id) {
    setWrittenHere(id);
  }

  usePostKeys(sheetRef, desk.neighbours, desk.open);

  return (
    <article className={POST_SHEET_CLASS} ref={sheetRef}>
      <div className={POST_STORY_SIDE_CLASS}>
        <PostStory story={story} titleId={titleId} url={post?.story.url ?? null} />
        <StoryPosts
          mayGenerate={content.isOn}
          onGenerate={(from) => {
            onPick(null);
            desk.generate(from);
          }}
          onOpen={desk.open}
          postId={id}
          posts={storyPosts.toReversed()}
          progress={desk.progressOf(story.id)}
          story={story}
        />
      </div>
      {isWriting ? (
        <PostWriting onPick={onPick} picked={picked} stepper={stepper} versions={versions} />
      ) : (
        <PostEditor
          content={content}
          isFresh={writtenHere === post.id}
          key={post.id}
          onDiscard={() => desk.discard(post.id)}
          onPick={onPick}
          onPost={(from) => desk.publish(post.id, from)}
          picked={picked}
          post={post}
          stepper={stepper}
        />
      )}
    </article>
  );
}

export function PostDialog({ content, desk, opened }: Readonly<PostDialogProps>) {
  const titleId = useId();
  const [picked, setPicked] = useState<ContentNetwork | null>(null);
  const [firstTitle] = useState(opened.story?.title);
  const { error, reload, story } = opened;

  return (
    <Modal
      height={POST_HEIGHT}
      labelledBy={titleId}
      onClose={desk.close}
      screenOnPhone
      width={DIALOG_WIDTH_POST}
    >
      <div className="contents" data-post-dialog="">
        <Text aria-live="polite" className="sr-only">
          {story === null || story.title === firstTitle ? null : story.title}
        </Text>
        {story === null ? (
          <PostPlaceholder error={error} onClose={desk.close} onRetry={reload} titleId={titleId} />
        ) : (
          <PostSheet
            content={content}
            desk={desk}
            onPick={setPicked}
            opened={opened}
            picked={picked}
            story={story}
            titleId={titleId}
          />
        )}
      </div>
    </Modal>
  );
}
