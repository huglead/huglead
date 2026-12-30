"use client";

import type { ContentPostDto, ContentVersionDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import type { PostText } from "../../hooks/usePostText";
import { useSetStoryLink } from "../../hooks/useSetStoryLink";
import { useWritePostVersion } from "../../hooks/useWritePostVersion";
import { type ActiveContent, CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { PostTextBox } from "./PostTextBox";
import { SendingNote } from "./SendingNote";
import { SentWords } from "./SentWords";
import { StoryLinkCard } from "./StoryLinkCard";
import { UnwrittenVersion } from "./UnwrittenVersion";
import { WritingLines } from "./WritingLines";

interface PostVersionProps {
  content: ActiveContent;
  goesOutWithout: boolean;
  isFresh: boolean;
  post: ContentPostDto;
  text: PostText;
  version: ContentVersionDto;
}

export function PostVersion({
  content,
  goesOutWithout,
  isFresh,
  post: { hasStoryLink, id: postId, story },
  text,
  version,
}: Readonly<PostVersionProps>) {
  const { id: organizationId } = useActiveOrganization();
  const { isPending, mutate: write } = useWritePostVersion(organizationId);
  const setStoryLink = useSetStoryLink(organizationId, postId);
  const { network, state } = version;

  switch (state) {
    case "ready":
    case "not_sent":
      return (
        <>
          {state === "not_sent" ? <SendingNote content={content} version={version} /> : null}
          <PostTextBox
            isFresh={isFresh}
            network={network}
            storyLink={
              <StoryLinkCard hasStoryLink={hasStoryLink} onChange={setStoryLink} story={story} />
            }
            text={text}
          />
        </>
      );
    case "posted":
    case "sending":
    case "unsure":
      return (
        <>
          {state === "unsure" ? <SendingNote content={content} version={version} /> : null}
          <SentWords
            storyLink={
              hasStoryLink && network === "linkedin" ? (
                <StoryLinkCard hasStoryLink story={story} />
              ) : null
            }
            text={version.text}
          />
        </>
      );
    case "writing":
      return (
        <>
          <Text className="sr-only" role="status">
            Writing the {CONTENT_NETWORK_NAMES[network]} version
          </Text>
          <WritingLines />
        </>
      );
    case "failed":
    case "missing":
      return (
        <UnwrittenVersion
          goesOutWithout={goesOutWithout}
          hasFailed={state === "failed"}
          isStarting={isPending}
          mayWrite={content.isOn}
          network={network}
          onWrite={() => write({ network, postId })}
        />
      );
  }
}
