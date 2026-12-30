import { CheckIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { cn, Link } from "@huglead/ui";
import { usePathname } from "next/navigation";
import { clockTime, dayAndTime } from "../../lib/content-calendar";
import { showsPhoto } from "../../lib/content-posts";
import {
  networkNames,
  type PostOutcome,
  postOutcome,
  versionsOnTile,
} from "../../lib/content-sending";
import { postHref } from "../../lib/post-address";
import { LoadingRing } from "../LoadingRing";
import { ContentNetworkLogo } from "./ContentNetworkLogo";
import { POST_OUTCOME_LABELS } from "./post-labels.constant";
import { StoryPhoto } from "./StoryPhoto";

export type TilePlace = "first" | "later" | "only" | "row";

interface PostTileProps {
  isWaiting: boolean;
  now: Date;
  onOpen: (postId: string) => void;
  place: TilePlace;
  post: ContentPostSummaryDto;
}

interface TileMarkProps {
  isInRow: boolean;
  outcome: PostOutcome;
}

interface TileWordsProps {
  place: TilePlace;
  words: string;
}

const MARK_CLASS = cn("absolute z-2 grid place-items-center");

function TileMark({ isInRow, outcome }: Readonly<TileMarkProps>) {
  if (outcome === "scheduled") {
    return null;
  }

  if (outcome === "posted" || outcome === "posting") {
    return (
      <span
        className={cn(MARK_CLASS, "size-4", isInRow ? "top-2.75 right-2" : "top-2.5 right-2.5")}
      >
        {outcome === "posted" ? (
          <CheckIcon aria-hidden="true" className="size-4" strokeWidth={2} />
        ) : (
          <LoadingRing size="xs" tone="current" />
        )}
      </span>
    );
  }

  return (
    <span
      className={cn(
        MARK_CLASS,
        "size-6 rounded-chip",
        isInRow ? "top-1.75 right-1.5" : "top-1.5 right-1.5",
        outcome === "failed"
          ? "bg-danger-tint text-danger-ink"
          : "bg-warning-tint text-warning-ink",
      )}
    >
      <ExclamationTriangleIcon aria-hidden="true" className="size-4" strokeWidth={2} />
    </span>
  );
}

function TileWords({ place, words }: Readonly<TileWordsProps>) {
  if (place === "row") {
    return null;
  }

  return (
    <span
      className={cn(
        "text-dense/4.5 font-medium text-pretty wrap-anywhere",
        place === "only" ? "line-clamp-4" : "",
        place === "first" ? "line-clamp-1" : "",
        place === "later" ? "line-clamp-2 pr-5" : "",
      )}
    >
      {words}
    </span>
  );
}

const PAIR_SHADE = cn("before:from-black/65 before:via-black/45 before:to-black/75");

const PHOTO_SHADES: Readonly<Record<TilePlace, string>> = {
  first: PAIR_SHADE,
  later: PAIR_SHADE,
  only: cn("before:from-black/70 before:via-black/15 before:via-45% before:to-black/75"),
  row: cn("before:from-black/60 before:via-black/60 before:to-black/70"),
};

const PLACE_CLASSES: Readonly<Record<TilePlace, string>> = {
  first: cn("min-h-20 flex-1 pb-2.5"),
  later: cn("min-h-20 flex-1 pb-2.5"),
  only: cn("min-h-35.5 flex-1 pb-2.5"),
  row: cn("min-h-9.5"),
};

export function PostTile({ isWaiting, now, onOpen, place, post }: Readonly<PostTileProps>) {
  const pathname = usePathname();
  const { id, scheduledAt, story } = post;
  const at = new Date(scheduledAt);
  const words = post.words ?? story.title;
  const outcome = postOutcome(post);
  const versions = versionsOnTile(post);
  const isPosted = outcome === "posted";
  const isInRow = place === "row";
  const hasPhoto = showsPhoto(post);
  const { label } = POST_OUTCOME_LABELS[outcome];

  return (
    <Link
      aria-label={`${label}, ${dayAndTime(at, now)}, ${networkNames(versions)}: ${words}`}
      className={cn(
        "group/tile relative flex w-full min-w-0 flex-col overflow-hidden rounded-control-sm px-2.5",
        "hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2",
        "focus-visible:outline-accent",
        PLACE_CLASSES[place],
        hasPhoto
          ? cn(
              "justify-end text-white before:absolute before:inset-0 before:z-1 before:bg-linear-to-b",
              PHOTO_SHADES[place],
            )
          : cn(
              "justify-between gap-2 transition-colors duration-150 ease-quick",
              place === "later" ? "pt-2.5" : "pt-8.5",
              isPosted
                ? "bg-bg-chip text-fg-soft hover:bg-bg-disabled"
                : "bg-accent-tint text-accent-ink hover:bg-accent-tint-hover",
            ),
        isInRow ? "justify-center pt-0" : "",
        isWaiting ? "opacity-45" : "",
      )}
      href={postHref(pathname, id)}
      onNavigate={(event) => {
        event.preventDefault();
        onOpen(id);
      }}
      prefetch={false}
      scroll={false}
      title={words}
    >
      {hasPhoto ? (
        <StoryPhoto
          className={cn(
            "absolute inset-0 size-full transition-[scale,filter] duration-240 ease-arrival",
            "group-hover/tile:scale-104",
            isPosted ? "grayscale group-hover/tile:grayscale-0" : "",
          )}
          loading="lazy"
          small
          story={{ ...story, isPhotoPending: false }}
        />
      ) : (
        <TileWords place={place} words={words} />
      )}
      <TileMark isInRow={isInRow} outcome={outcome} />
      <span
        className={cn(
          "relative z-2 flex items-center justify-between gap-x-1.5 gap-y-1 text-xs/4.5 font-medium",
          "whitespace-nowrap tabular-nums @min-[68rem]:text-dense/4.5",
          isInRow ? "pr-6" : "flex-wrap",
        )}
      >
        {clockTime(at)}
        <span className="flex gap-1.25">
          {versions.map(({ network }) => (
            <ContentNetworkLogo
              className="size-3.5 [&_path]:fill-current"
              key={network}
              network={network}
            />
          ))}
        </span>
      </span>
    </Link>
  );
}
