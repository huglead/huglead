import { cn, LinkedInLogo, XLogo } from "@huglead/ui";
import type { ReactNode } from "react";
import { Img, staticFile } from "remotion";
import { leads, noisePosts, type PublicPost } from "../../fixtures";
import { PostAvatar } from "../../kit/PostCard";
import { textureFile } from "../../video";
import { BACK, BOX, ID, LABEL_WIDTH, SEAM, type BoxKey } from "./timeline";

const FIBRE = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><filter id="f"><feTurbulence type="fractalNoise" baseFrequency="0.5 0.9" numOctaves="2" seed="4" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0.45 0 0 0 0 0.29 0 0 0 0 0.13 0.7 0 0 0 -0.26"/></filter><rect width="480" height="320" filter="url(#f)"/></svg>`,
)}")`;

export const KRAFT_SHEET = { height: 620, width: 900 } as const;

export function KraftSheet() {
  return (
    <div
      className="absolute inset-0"
      style={{ backgroundImage: `${FIBRE}, linear-gradient(165deg, #e8c89f, #d6b083)` }}
    />
  );
}

export function KraftInsideSheet() {
  return (
    <div
      className="absolute inset-0"
      style={{ backgroundImage: `${FIBRE}, linear-gradient(180deg, #b98f60, #cfa97c)` }}
    />
  );
}

export function Kraft({ sheet = "kraft" }: Readonly<{ sheet?: "inside" | "kraft" }>) {
  return (
    <Img
      alt=""
      className="absolute inset-0 size-full max-w-none"
      src={staticFile(textureFile(ID, sheet))}
    />
  );
}

interface ParcelText {
  post: PublicPost;
  size: string;
  text: string;
}

function noise(id: string): PublicPost {
  const post = noisePosts.find((entry) => entry.id === id);

  if (post === undefined) {
    throw new Error(`No noise post "${id}" in the fixtures.`);
  }

  return post;
}

function rachel(): ParcelText {
  const { post } = leads.rachel;

  if (post?.question === undefined) {
    throw new Error("Rachel's post needs its short question.");
  }

  return { post, size: cn("text-[66px]/[74px]"), text: post.question };
}

const texts: Record<BoxKey, ParcelText> = {
  ask: rachel(),
  bone: {
    post: noise("noise-dog"),
    size: cn("text-[66px]/[72px]"),
    text: noise("noise-dog").text,
  },
  chilli: {
    post: noise("noise-hot-take"),
    size: cn("text-[104px]/[108px]"),
    text: noise("noise-hot-take").text,
  },
  trophy: {
    post: noise("noise-trophy"),
    size: cn("text-[84px]/[90px]"),
    text: noise("noise-trophy").text,
  },
};

const ASK = "What can replace";

function Marked({ amount, text }: Readonly<{ amount: number; text: string }>) {
  if (amount === 0 || !text.startsWith(ASK)) {
    return text;
  }

  return (
    <>
      <span
        className="bg-linear-to-r from-[#a9c8ff] to-[#a9c8ff] bg-no-repeat"
        style={{ backgroundSize: `${amount * 100}% 100%` }}
      >
        {ASK}
      </span>
      {text.slice(ASK.length)}
    </>
  );
}

function ShippingLabel({ box, highlight }: Readonly<{ box: BoxKey; highlight: number }>) {
  const { post, size, text } = texts[box];
  const Source = post.source === "x" ? XLogo : LinkedInLogo;

  return (
    <div
      className="absolute top-7 bottom-7 left-7 flex flex-col gap-7 rounded-[20px] bg-bg py-7 pr-5 pl-6"
      style={{
        boxShadow: "0 1px 2px rgb(74 46 16 / 0.35), 0 6px 14px rgb(74 46 16 / 0.12)",
        width: LABEL_WIDTH - 28,
      }}
    >
      <div className="flex items-center gap-5">
        <PostAvatar className="size-24 text-[44px]" post={post} />
        <div className="flex flex-1 flex-col gap-3.5">
          <div className="h-5 w-44 rounded-full bg-border-strong" />
          <div className="h-4 w-28 rounded-full bg-border" />
        </div>
        <Source className="size-13 shrink-0" />
      </div>
      <p className={cn("font-medium tracking-[-0.025em] text-fg", size)}>
        <Marked amount={highlight} text={text} />
      </p>
    </div>
  );
}

function Print() {
  return (
    <svg
      aria-hidden="true"
      className="absolute right-10 bottom-10 w-34 text-[#8a6236]"
      fill="none"
      opacity={0.75}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={7}
      viewBox="0 0 150 90"
    >
      <path d="M38 70V14M18 34L38 12L58 34M112 70V14M92 34L112 12L132 34M12 84H138" />
    </svg>
  );
}

interface LidProps {
  box: BoxKey;
  highlight?: number;
  width: number;
}

export function Lid({ box, highlight = 0, width }: Readonly<LidProps>) {
  return (
    <div className="absolute inset-y-0 left-0" style={{ width }}>
      <Kraft />
      <div
        className="absolute inset-y-0 w-18.5 -translate-x-1/2 bg-[#efe0c4]/70"
        style={{ left: SEAM, boxShadow: "0 0 0 1px rgb(120 82 40 / 0.18)" }}
      />
      <div
        className="absolute inset-y-0 w-0.75 -translate-x-1/2 bg-[#7a5428]/45"
        style={{ left: SEAM }}
      />
      <ShippingLabel box={box} highlight={highlight} />
      <Print />
      <div
        className="absolute inset-0"
        style={{
          boxShadow:
            "inset 0 3px 0 rgb(255 244 224 / 0.75), inset 3px 0 0 rgb(255 244 224 / 0.4), inset 0 -5px 0 rgb(110 72 32 / 0.28), inset -3px 0 0 rgb(110 72 32 / 0.2)",
        }}
      />
    </div>
  );
}

interface ParcelProps {
  children: ReactNode;
  left: number;
  width: number;
}

export function Parcel({ children, left, width }: Readonly<ParcelProps>) {
  return (
    <div
      className="absolute rounded-[10px]"
      style={{
        boxShadow:
          "0 4px 6px rgb(20 40 80 / 0.22), 0 22px 34px -6px rgb(20 40 80 / 0.28), 0 60px 80px -20px rgb(20 40 80 / 0.3)",
        height: BOX.height,
        left,
        top: BOX.y - BOX.height / 2,
        width,
      }}
    >
      {children}
    </div>
  );
}

export function BackParcel({ left, width }: Readonly<{ left: number; width: number }>) {
  return (
    <div
      className="absolute overflow-clip rounded-[10px]"
      style={{
        boxShadow: "0 4px 6px rgb(20 40 80 / 0.2), 0 0 40px rgb(20 40 80 / 0.16)",
        height: BACK.height,
        left,
        top: BACK.y - BACK.height / 2,
        width,
      }}
    >
      <Kraft />
      <div className="absolute top-7 left-7 flex w-90 items-center gap-5 rounded-[18px] bg-bg p-6 pb-40">
        <div className="size-18 rounded-full bg-border-strong" />
        <div className="flex flex-1 flex-col gap-3">
          <div className="h-4.5 w-36 rounded-full bg-border-strong" />
          <div className="h-3.5 w-24 rounded-full bg-border" />
        </div>
      </div>
      <div className="absolute inset-0 shadow-[inset_0_3px_0_rgb(255_244_224/0.7)]" />
    </div>
  );
}
