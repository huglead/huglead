"use client";

import type { WrittenNetwork } from "@huglead/shared/constants";
import type { ContentPostDto, ContentVersionState } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import type { PostText } from "../../hooks/usePostText";
import { useSetStoryLink } from "../../hooks/useSetStoryLink";
import { useWritePostVersion } from "../../hooks/useWritePostVersion";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { PostTextBox } from "./PostTextBox";
import { StoryLinkCard } from "./StoryLinkCard";
import { UnwrittenVersion } from "./UnwrittenVersion";
import { WritingLines } from "./WritingLines";

interface PostVersionProps {
  isFresh: boolean;
  network: WrittenNetwork;
  post: ContentPostDto;
  state: ContentVersionState;
  text: PostText;
}

export function PostVersion({ isFresh, network, post, state, text }: Readonly<PostVersionProps>) {
  const { id: organizationId } = useActiveOrganization();
  const { isPending, mutate: write } = useWritePostVersion(organizationId);
  const { mutate: setStoryLink } = useSetStoryLink(organizationId, post.id);

  if (state === "ready") {
    return (
      <PostTextBox
        isFresh={isFresh}
        network={network}
        storyLink={
          <StoryLinkCard
            hasStoryLink={post.hasStoryLink}
            onChange={setStoryLink}
            story={post.story}
          />
        }
        text={text}
      />
    );
  }

  if (state === "writing") {
    return (
      <>
        <Text className="sr-only" role="status">
          Writing the {CONTENT_NETWORK_NAMES[network]} version
        </Text>
        <WritingLines />
      </>
    );
  }

  return (
    <UnwrittenVersion
      hasFailed={state === "failed"}
      isStarting={isPending}
      network={network}
      onWrite={() => write({ network, postId: post.id })}
    />
  );
}
