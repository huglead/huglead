"use client";

import { CalendarDaysIcon, PaperAirplaneIcon } from "@heroicons/react/24/outline";
import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { Button, Popover } from "@huglead/ui";
import { type Ref, useRef, useState } from "react";
import { useHeldTime } from "../../hooks/useHeldTime";
import { useKeepElementFocus } from "../../hooks/useKeepElementFocus";
import { useMisclickGuard } from "../../hooks/useMisclickGuard";
import { dayAndTime } from "../../lib/content-calendar";
import { busyDays } from "../../lib/post-times";
import { FOOT_BUTTONS_CLASS, FOOT_MAIN_CLASS } from "./post-layout.constant";
import { discardOption, Foot, MoreOptions } from "./PostFoot";
import { PostTimePicker } from "./PostTimePicker";

type MainAction = "Post" | "Schedule" | "Unschedule";

interface MainButtonProps {
  action: MainAction;
  isDisabled: boolean;
  isSaving: boolean;
  onPress: () => void;
  ref: Ref<HTMLButtonElement>;
}

interface TimeButtonProps {
  at: Date;
  isDisabled: boolean;
  now: Date;
  onChangeTime: (at: Date) => void;
  onOpenChange: (isOpen: boolean) => void;
  postId: string;
  posts: readonly ContentPostSummaryDto[];
}

interface UnsentFootProps extends Omit<
  TimeButtonProps,
  "isDisabled" | "onChangeTime" | "onOpenChange"
> {
  isSaving: boolean;
  mayPost: boolean;
  onChangeTime: (at: Date, onSettled?: () => void) => void;
  onDiscard: () => void;
  onPost: () => void;
  onSchedule: () => void;
  onUnschedule: () => void;
  status: "draft" | "scheduled";
}

function MainButton({ action, isDisabled, isSaving, onPress, ref }: Readonly<MainButtonProps>) {
  const isGuarding = useMisclickGuard();
  const isQuiet = action === "Unschedule";

  return (
    <Button
      className={FOOT_MAIN_CLASS}
      color={isQuiet ? "neutral" : "primary"}
      disabled={isDisabled}
      onClick={() => {
        if (!isGuarding) {
          onPress();
        }
      }}
      ref={ref}
      status={isSaving ? "pending" : "idle"}
      variant={isQuiet ? "outline" : "solid"}
    >
      {action}
    </Button>
  );
}

function TimeButton({
  at,
  isDisabled,
  now,
  onChangeTime,
  onOpenChange,
  postId,
  posts,
}: Readonly<TimeButtonProps>) {
  const pickedDayRef = useRef<HTMLButtonElement>(null);

  return (
    <Popover
      align="start"
      aria-label="Pick a day and time"
      className="w-78"
      initialFocus={pickedDayRef}
      onOpenChange={onOpenChange}
      trigger={
        <Button className="-ml-3.5" color="neutral" disabled={isDisabled} variant="plain">
          <CalendarDaysIcon />
          {dayAndTime(at, now)}
        </Button>
      }
    >
      <PostTimePicker
        at={at}
        busy={busyDays(posts, postId)}
        now={now}
        onPick={onChangeTime}
        pickedDayRef={pickedDayRef}
      />
    </Popover>
  );
}

export function UnsentFoot({
  at,
  isSaving,
  mayPost,
  now,
  onChangeTime,
  onDiscard,
  onPost,
  onSchedule,
  onUnschedule,
  postId,
  posts,
  status,
}: Readonly<UnsentFootProps>) {
  const buttonsRef = useRef<HTMLDivElement>(null);
  const mainRef = useKeepElementFocus<HTMLButtonElement>();
  const [isPostNow, setIsPostNow] = useState(false);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const isScheduled = status === "scheduled";
  const waiting = isScheduled
    ? ({ action: "Unschedule", onPress: onUnschedule } as const)
    : ({ action: "Schedule", onPress: onSchedule } as const);
  const { action, onPress } =
    isPostNow && mayPost ? ({ action: "Post", onPress: onPost } as const) : waiting;
  const held = useHeldTime({
    at,
    isChoosing: isPickerOpen || isMenuOpen || action === "Post",
    onChoose: onChangeTime,
  });

  return (
    <Foot
      outcome={status}
      status={
        action === "Post" ? (
          <>
            <PaperAirplaneIcon aria-hidden="true" className="size-4.5" />
            Goes out right away
          </>
        ) : null
      }
      time={
        action === "Post" ? null : (
          <TimeButton
            at={isScheduled ? held.shownAt : at}
            isDisabled={isScheduled && !mayPost}
            now={now}
            onChangeTime={isScheduled ? held.hold : onChangeTime}
            onOpenChange={setIsPickerOpen}
            postId={postId}
            posts={posts}
          />
        )
      }
    >
      <div className={FOOT_BUTTONS_CLASS} ref={buttonsRef}>
        <MainButton
          action={action}
          isDisabled={!mayPost && action !== "Unschedule"}
          isSaving={isSaving}
          key={action}
          onPress={() => {
            held.drop();
            onPress();
          }}
          ref={mainRef}
        />
        <MoreOptions
          focusAfterPick={() => buttonsRef.current?.querySelector("button") ?? null}
          isMainQuiet={action === "Unschedule"}
          onOpenChange={setIsMenuOpen}
          options={[
            action === "Post"
              ? {
                  icon: <CalendarDaysIcon />,
                  label: isScheduled ? "Keep scheduled" : "Schedule",
                  onPick: () => setIsPostNow(false),
                }
              : {
                  icon: <PaperAirplaneIcon />,
                  isDisabled: !mayPost,
                  label: "Post now",
                  onPick: () => setIsPostNow(true),
                },
            discardOption(() => {
              held.drop();
              onDiscard();
            }),
          ]}
        />
      </div>
    </Foot>
  );
}
