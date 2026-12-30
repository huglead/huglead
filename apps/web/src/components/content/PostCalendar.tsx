"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { Button, ButtonIcon, cn, Heading, Text } from "@huglead/ui";
import { useId, useState } from "react";
import { useFormatNow } from "../../hooks/useNowTick";
import {
  type CalendarDay,
  calendarDays,
  monthName,
  monthOf,
  monthTitle,
  weekdayName,
} from "../../lib/content-calendar";
import { showsPhoto } from "../../lib/content-posts";
import { PostTile, type TilePlace } from "./PostTile";

const MOST_FULL_TILES = 2;
const DAYS_A_WEEK = 7;
const SKELETON_DAYS = 35;

const WALL_CLASS = cn(
  "mt-2 grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2",
  "@min-[44rem]:grid-cols-7 @min-[44rem]:gap-1.5 @min-[44rem]:rounded-panel @min-[44rem]:bg-bg",
  "@min-[44rem]:p-1.5 @min-[44rem]:shadow-panel",
);

interface PostCalendarProps {
  isWaiting: (post: ContentPostSummaryDto) => boolean;
  onOpen: (postId: string) => void;
  posts: readonly ContentPostSummaryDto[];
  shownPostId: string | null;
}

interface CalendarCellProps extends Pick<PostCalendarProps, "isWaiting" | "onOpen"> {
  day: CalendarDay;
  now: Date;
}

function placeOf(index: number, count: number): TilePlace {
  if (count > MOST_FULL_TILES) {
    return "row";
  }

  if (count === 1) {
    return "only";
  }

  return index === 0 ? "first" : "later";
}

function dayNameColor({ isPast, isToday, posts }: CalendarDay): string {
  const [first] = posts;

  if (isToday) {
    return cn("justify-center bg-accent-fill text-accent-fg");
  }

  if (first === undefined) {
    return isPast ? cn("text-fg-faint") : cn("text-fg-soft");
  }

  if (posts.length > MOST_FULL_TILES) {
    return cn("text-fg-soft");
  }

  if (showsPhoto(first)) {
    return cn("text-white");
  }

  return isPast ? cn("text-fg-soft") : cn("text-accent-ink");
}

function CalendarCell({ day, isWaiting, now, onOpen }: Readonly<CalendarCellProps>) {
  const { date, isInMonth, isToday, posts } = day;

  if (!isInMonth) {
    return <div className="hidden min-h-11 @min-[44rem]:block" />;
  }

  const isFull = posts.length > MOST_FULL_TILES;

  return (
    <div
      className={cn(
        "relative min-w-0 flex-col rounded-control-sm",
        posts.length === 0
          ? cn(
              "min-h-14 bg-bg shadow-panel @min-[44rem]:min-h-11 @min-[44rem]:bg-bg-elevated/60",
              "@min-[44rem]:shadow-none",
            )
          : "",
        posts.length > 0 || isToday ? "flex" : "hidden @min-[44rem]:flex",
        isFull ? "gap-1 bg-bg-elevated/60 pb-1" : "gap-1.5",
      )}
    >
      <span
        className={cn(
          "pointer-events-none flex h-6 min-w-6 items-center rounded-chip px-1.5 text-dense/none",
          "font-medium tabular-nums",
          isFull ? "mt-1.5 ml-1 self-start" : "absolute top-1.5 left-1 z-3",
          dayNameColor(day),
        )}
      >
        <span className="mr-1 @min-[44rem]:hidden">{weekdayName(date)}</span>
        {date.getDate()}
      </span>
      {posts.map((post, index) => (
        <PostTile
          isWaiting={isWaiting(post)}
          key={post.id}
          now={now}
          onOpen={onOpen}
          place={placeOf(index, posts.length)}
          post={post}
        />
      ))}
    </div>
  );
}

export function PostCalendar({
  isWaiting,
  onOpen,
  posts,
  shownPostId,
}: Readonly<PostCalendarProps>) {
  const titleId = useId();
  const now = new Date(useFormatNow());
  const thisMonth = monthOf(now);
  const [month, setMonth] = useState(thisMonth);
  const [followed, setFollowed] = useState<string | null>(null);
  const shown = posts.find(({ id }) => id === shownPostId);
  const shownPlace = shown === undefined ? null : `${shown.id} ${shown.scheduledAt}`;
  const days = calendarDays(month, now, posts);
  const isThisMonth = month.getTime() === thisMonth.getTime();
  const isEmpty = days.every((day) => !day.isInMonth || day.posts.length === 0);

  if (followed !== shownPlace) {
    setFollowed(shownPlace);

    if (shown !== undefined) {
      setMonth(monthOf(new Date(shown.scheduledAt)));
    }
  }

  return (
    <section aria-labelledby={titleId} className="@container">
      <header className="flex h-9 items-center gap-1">
        <Heading aria-live="polite" className="mr-2 text-title" id={titleId} level={2}>
          {monthTitle(month)}
        </Heading>
        <ButtonIcon
          aria-label="Previous month"
          onClick={() => setMonth(monthOf(month, -1))}
          size="md"
        >
          <ChevronLeftIcon className="size-4" />
        </ButtonIcon>
        <ButtonIcon aria-label="Next month" onClick={() => setMonth(monthOf(month, 1))} size="md">
          <ChevronRightIcon className="size-4" />
        </ButtonIcon>
        {isThisMonth ? null : (
          <Button
            className="ml-auto"
            color="neutral"
            onClick={() => setMonth(thisMonth)}
            size="sm"
            variant="plain"
          >
            Today
          </Button>
        )}
      </header>
      <div className={WALL_CLASS}>
        {days.slice(0, DAYS_A_WEEK).map(({ date }) => (
          <span
            className="hidden h-8 items-center px-2.5 text-dense/4.5 text-fg-muted @min-[44rem]:flex"
            key={date.getDay()}
          >
            {weekdayName(date)}
          </span>
        ))}
        {days.map((day) => (
          <CalendarCell
            day={day}
            isWaiting={isWaiting}
            key={day.date.getTime()}
            now={now}
            onOpen={onOpen}
          />
        ))}
      </div>
      {isEmpty && !isThisMonth ? (
        <Text className="mt-3 text-row/5.5 text-fg-soft @min-[44rem]:hidden">
          No posts in {monthName(month)}
        </Text>
      ) : null}
    </section>
  );
}

export function PostCalendarSkeleton() {
  return (
    <div aria-hidden="true" className="@container">
      <div className="flex h-9 items-center">
        <span className="skeleton h-5 w-36 rounded-chip" />
      </div>
      <div className={WALL_CLASS}>
        {Array.from({ length: SKELETON_DAYS }, (_, index) => (
          <span
            className="skeleton min-h-14 rounded-control-sm not-nth-[-n+4]:hidden @min-[44rem]:min-h-24 @min-[44rem]:not-nth-[-n+4]:block"
            key={index}
          />
        ))}
      </div>
    </div>
  );
}
