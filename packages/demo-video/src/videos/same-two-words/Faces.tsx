import {
  CameraIcon,
  FireIcon,
  GiftIcon,
  GlobeAltIcon,
  MusicalNoteIcon,
  PuzzlePieceIcon,
  SunIcon,
  TrophyIcon,
  UserIcon,
} from "@heroicons/react/24/solid";
import { cn, LinkedInLogo, RedditLogo, Wordmark, XLogo } from "@huglead/ui";
import { MessageBubble } from "@web/components/leads/MessageBubble";
import { useLayoutEffect, useRef, type ComponentType, type ReactNode, type SVGProps } from "react";
import { PostAvatar } from "../../kit/PostCard";
import { CopyButton } from "../../product/MessageCard";
import { ProductStage } from "../../product/ProductStage";
import type { CardTexture } from "../../video";
import { BUBBLE_WIDTH, phraseRange } from "./measure";
import { ASK_BEFORE, FIRST_NAME, GREETING, MESSAGE, POST, REPLY_BEFORE } from "./script";
import {
  BOARD,
  BOARD_LIFT,
  LINE,
  ORIGIN,
  PHONE,
  PHRASE,
  PHRASE_LEFT,
  SEND,
  TEXT_CLASS,
  ZOOM,
} from "./stage";

const SHARP = 2;
const HIDDEN = "same-two-words";
const PAD = { x: 14, y: 12 };

interface SheetProps {
  children: ReactNode;
  className?: string;
}

function Sheet({ children, className }: Readonly<SheetProps>) {
  return (
    <div className={cn("absolute inset-0 overflow-clip font-sans text-fg", className)}>
      <div className="absolute top-0 left-0" style={{ zoom: SHARP }}>
        {children}
      </div>
    </div>
  );
}

function rowTop(area: { y: number }, row: number): number {
  return ORIGIN.y - area.y + (row - 0.5) * LINE * ZOOM;
}

function PostSheet() {
  return (
    <Sheet className="bg-white">
      <div
        className="absolute flex items-center gap-7"
        style={{ left: PHRASE_LEFT - BOARD.x, top: 36, width: 800 }}
      >
        <PostAvatar className="size-37" post={POST} />
        <span className="flex flex-1 flex-col gap-5">
          <span className="h-8 w-80 rounded-full bg-[#c3cee2]" />
          <span className="h-6 w-50 rounded-full bg-[#dfe6f2]" />
        </span>
        <LinkedInLogo className="size-26 shrink-0" />
      </div>
      <div
        className={cn("absolute whitespace-pre", TEXT_CLASS)}
        style={{
          left: (PHRASE_LEFT - BOARD.x) / ZOOM,
          top: (rowTop(BOARD, -1) - BOARD_LIFT) / ZOOM,
          zoom: ZOOM,
        }}
      >
        {ASK_BEFORE}
      </div>
    </Sheet>
  );
}

function MessageSheet() {
  const text = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (text.current === null) {
      return;
    }

    CSS.highlights.set(HIDDEN, new Highlight(phraseRange(text.current)));
    return () => {
      CSS.highlights.delete(HIDDEN);
    };
  }, []);

  return (
    <Sheet className="bg-white">
      <style>{`::highlight(${HIDDEN}) { color: transparent; }`}</style>
      <div
        className="absolute"
        style={{
          left: (PHRASE_LEFT - BOARD.x) / ZOOM - PAD.x,
          top: (rowTop(BOARD, -2) - BOARD_LIFT) / ZOOM - PAD.y,
          width: BUBBLE_WIDTH,
          zoom: ZOOM,
        }}
      >
        <MessageBubble message={MESSAGE} textRef={text} />
      </div>
    </Sheet>
  );
}

export const COPY_SIZE = { height: 128, width: 336 };

function CopyFace({ copied = false }: Readonly<{ copied?: boolean }>) {
  return (
    <div className="absolute" style={{ zoom: SHARP * 3.5 }}>
      <ProductStage height={36} width={96}>
        <CopyButton copied={copied} />
      </ProductStage>
    </div>
  );
}

function CopiedFace() {
  return <CopyFace copied />;
}

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

interface NoiseLook {
  color: string;
  Icon: Icon;
  Logo: ComponentType<{ className?: string }>;
  tint: string;
}

const noise: readonly NoiseLook[] = [
  { color: "#f59e0b", Icon: TrophyIcon, Logo: LinkedInLogo, tint: "#ffe9bf" },
  { color: "#db4f8f", Icon: MusicalNoteIcon, Logo: XLogo, tint: "#ffd9e8" },
  { color: "#12965e", Icon: PuzzlePieceIcon, Logo: RedditLogo, tint: "#d3f3e2" },
  { color: "#7c5cf0", Icon: CameraIcon, Logo: LinkedInLogo, tint: "#e4dcff" },
  { color: "#f2762e", Icon: SunIcon, Logo: XLogo, tint: "#ffe0c7" },
  { color: "#c2283f", Icon: GiftIcon, Logo: LinkedInLogo, tint: "#ffdbe0" },
  { color: "#1791b8", Icon: GlobeAltIcon, Logo: RedditLogo, tint: "#cfeefa" },
  { color: "#ea580c", Icon: FireIcon, Logo: XLogo, tint: "#ffe2cf" },
];

function noiseSheet({ color, Icon, Logo, tint }: NoiseLook): ComponentType {
  return function NoiseSheet() {
    return (
      <Sheet className="bg-white">
        <div className="absolute top-7 left-11 flex w-219 items-center gap-6">
          <span className="flex size-22 items-center justify-center rounded-full bg-[#dbe3f0]">
            <UserIcon className="size-13 text-[#9fb0cc]" />
          </span>
          <span className="h-7 w-70 rounded-full bg-[#c3cee2]" />
          <Logo className="ml-auto size-18" />
        </div>
        <div
          className="absolute top-32 left-11 flex h-92 w-219 items-start justify-center rounded-3xl pt-3"
          style={{ backgroundColor: tint }}
        >
          <Icon className="size-44" style={{ color }} />
        </div>
      </Sheet>
    );
  };
}

function CabFace() {
  return (
    <div className="absolute inset-0 flex items-center justify-center text-white">
      <Wordmark className="h-full" />
    </div>
  );
}

function mark(character: string): ComponentType {
  return function MarkFace() {
    return (
      <div
        className={cn("absolute whitespace-pre text-white", TEXT_CLASS)}
        style={{ left: 0.4, top: 0, zoom: ZOOM * SHARP }}
      >
        {character}
      </div>
    );
  };
}

function PhoneHeader() {
  return (
    <div
      className="absolute flex items-center gap-6 border-b-2 border-border bg-white px-14 pt-5 pb-4 text-[56px]/none font-semibold tracking-tight"
      style={{ width: PHONE.width }}
    >
      <PostAvatar className="size-22" post={POST} />
      {FIRST_NAME}
      <span className="ml-auto flex gap-4">
        <span className="size-4 rounded-full bg-border-strong" />
        <span className="size-4 rounded-full bg-border-strong" />
        <span className="size-4 rounded-full bg-border-strong" />
      </span>
    </div>
  );
}

const FIELD_LEFT = PHRASE_LEFT - PHONE.x - PAD.x * ZOOM + 12;
const FIELD_WIDTH = PHONE.width - FIELD_LEFT * 2;

function Arrow({ bright }: Readonly<{ bright: boolean }>) {
  return (
    <span
      className={cn(
        "absolute flex size-25 -translate-1/2 items-center justify-center rounded-full text-white",
        bright ? "bg-[#34a853]" : "bg-[#c6d2e4]",
      )}
      style={{ left: SEND.x - PHONE.x, top: SEND.y - PHONE.y }}
    >
      <svg aria-hidden="true" className="size-15" fill="none" viewBox="0 0 24 24">
        <path
          d="M12 20V5M5.5 11.5 12 5l6.5 6.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="3"
        />
      </svg>
    </span>
  );
}

function ChatText({ className }: Readonly<{ className?: string }>) {
  return (
    <div
      className={cn("absolute whitespace-pre", TEXT_CLASS, className)}
      style={{ left: (PHRASE_LEFT - PHONE.x) / ZOOM, top: rowTop(PHONE, -2) / ZOOM, zoom: ZOOM }}
    >
      {`${GREETING}\n${REPLY_BEFORE}\n`}
      <span className="invisible">{PHRASE}</span>.
    </div>
  );
}

function EmptyChat() {
  return (
    <Sheet className="bg-[#eef3f9]">
      <PhoneHeader />
      <span
        className="absolute rounded-[48px] border-3 border-[#cbd7e8] bg-white"
        style={{ height: 172, left: FIELD_LEFT, top: 375, width: FIELD_WIDTH }}
      />
      <Arrow bright={false} />
    </Sheet>
  );
}

const TALL = { height: 392, top: 155 };

function FilledChat() {
  return (
    <Sheet className="bg-[#eef3f9]">
      <PhoneHeader />
      <span
        className="absolute rounded-[48px] border-3 border-[#cbd7e8] bg-white"
        style={{ ...TALL, left: FIELD_LEFT, width: FIELD_WIDTH }}
      />
      <ChatText />
      <Arrow bright />
    </Sheet>
  );
}

function SentChat() {
  return (
    <Sheet className="bg-[#eef3f9]">
      <PhoneHeader />
      <span
        className="absolute rounded-[48px] rounded-br-xl bg-[#2f9e4f]"
        style={{ ...TALL, left: FIELD_LEFT, width: FIELD_WIDTH }}
      />
      <ChatText className="text-white" />
      <svg
        aria-hidden="true"
        className="absolute size-20 text-white"
        fill="none"
        style={{ left: SEND.x - PHONE.x - 44, top: SEND.y - PHONE.y - 32 }}
        viewBox="0 0 24 24"
      >
        <path
          d="m2.5 12.5 4 4 8.5-9M11 15.5l1.2 1 8.3-9"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2.4"
        />
      </svg>
    </Sheet>
  );
}

function sheet(component: ComponentType, size: { height: number; width: number }): CardTexture {
  return { component, height: size.height * SHARP, width: size.width * SHARP };
}

export const NOISE_COUNT = noise.length;
export const CAB_FACE = { height: 60, width: 210 };
export const MARK_FACE = { height: 106, width: 60 };

export const textures: Record<string, CardTexture> = {
  ask: sheet(PostSheet, BOARD),
  cab: sheet(CabFace, CAB_FACE),
  "chat-empty": sheet(EmptyChat, PHONE),
  "chat-filled": sheet(FilledChat, PHONE),
  "chat-sent": sheet(SentChat, PHONE),
  copied: sheet(CopiedFace, COPY_SIZE),
  copy: sheet(CopyFace, COPY_SIZE),
  "mark-ask": sheet(mark("?"), MARK_FACE),
  "mark-stop": sheet(mark("."), MARK_FACE),
  message: sheet(MessageSheet, BOARD),
  ...Object.fromEntries(
    noise.map((look, index) => [`noise-${index}`, sheet(noiseSheet(look), BOARD)]),
  ),
};
