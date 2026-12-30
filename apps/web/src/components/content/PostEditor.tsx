"use client";

import { TrashIcon } from "@heroicons/react/24/outline";
import type { ContentNetwork, ContentPostDto } from "@huglead/shared/dtos";
import { Button, Chip, cn, Text } from "@huglead/ui";
import { type ReactNode, useState } from "react";
import { NOT_SAVED, usePostText } from "../../hooks/usePostText";
import { firstToShow, isWrittenNetwork } from "../../lib/content-posts";
import { AutosaveStatus } from "../forms/AutosaveStatus";
import { POST_STATUS_LABELS } from "./post-labels.constant";
import {
  POST_BAR_CLASS,
  POST_BODY_CLASS,
  POST_FOOT_CLASS,
  POST_SIDE_CLASS,
} from "./post-layout.constant";
import { PostNetworks } from "./PostNetworks";
import { PostVersion } from "./PostVersion";

interface PostEditorProps {
  isFresh: boolean;
  onDiscard: () => void;
  onPick: (network: ContentNetwork) => void;
  picked: ContentNetwork | null;
  post: ContentPostDto;
  stepper: ReactNode;
}

interface StatusChipProps {
  className: string;
  status: ContentPostDto["status"];
}

function StatusChip({ className, status }: Readonly<StatusChipProps>) {
  const { color, label } = POST_STATUS_LABELS[status];

  return (
    <Chip className={className} color={color}>
      {label}
    </Chip>
  );
}

export function PostEditor({
  isFresh,
  onDiscard,
  onPick,
  picked,
  post,
  stepper,
}: Readonly<PostEditorProps>) {
  const { status, versions } = post;
  const [first] = useState(() => firstToShow(versions));
  const texts = { linkedin: usePostText(post, "linkedin"), x: usePostText(post, "x") };
  const shown = versions.find(({ network }) => network === (picked ?? first)) ?? versions[0];
  const network = shown !== undefined && isWrittenNetwork(shown.network) ? shown.network : null;
  const isFailing = texts.linkedin.isFailing || texts.x.isFailing;

  return (
    <div className={POST_SIDE_CLASS}>
      <header className={POST_BAR_CLASS}>
        <PostNetworks onPick={onPick} shown={network} versions={versions} />
        {isFailing ? (
          <Text className="text-dense/4.5 text-danger" role="alert">
            {NOT_SAVED}
          </Text>
        ) : (
          <AutosaveStatus status={network === null ? "idle" : texts[network].status} />
        )}
        <StatusChip className="max-lg:hidden" status={status} />
        {stepper}
      </header>
      <div className={POST_BODY_CLASS}>
        {network === null || shown === undefined ? null : (
          <PostVersion
            isFresh={isFresh}
            key={network}
            network={network}
            post={post}
            state={shown.state}
            text={texts[network]}
          />
        )}
      </div>
      <footer className={cn(POST_FOOT_CLASS, "justify-between lg:justify-end")}>
        <StatusChip className="lg:hidden" status={status} />
        <Button color="neutral" onClick={onDiscard} variant="outline">
          <TrashIcon />
          Discard
        </Button>
      </footer>
    </div>
  );
}
