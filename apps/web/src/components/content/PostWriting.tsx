import type { ContentNetwork } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { LoadingRing } from "../LoadingRing";
import {
  POST_BAR_CLASS,
  POST_BODY_CLASS,
  POST_FOOT_CLASS,
  POST_SIDE_CLASS,
} from "./post-layout.constant";
import { PostNetworks, type VersionState } from "./PostNetworks";
import { WritingLines } from "./WritingLines";

interface PostWritingProps {
  onPick: (network: ContentNetwork) => void;
  picked: ContentNetwork | null;
  stepper: ReactNode;
  versions: readonly VersionState[];
}

export function PostWriting({ onPick, picked, stepper, versions }: Readonly<PostWritingProps>) {
  return (
    <div className={POST_SIDE_CLASS}>
      <header className={POST_BAR_CLASS}>
        <PostNetworks onPick={onPick} shown={picked} versions={versions} />
        {stepper}
      </header>
      <div className={POST_BODY_CLASS}>
        <WritingLines />
      </div>
      <footer className={POST_FOOT_CLASS}>
        <LoadingRing size="xs" />
        <Text className="text-fg-muted" role="status">
          Writing your post
        </Text>
      </footer>
    </div>
  );
}
