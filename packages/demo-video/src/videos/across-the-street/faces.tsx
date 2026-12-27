import {
  CakeIcon,
  CameraIcon,
  ChartBarIcon,
  FireIcon,
  GiftIcon,
  HandThumbUpIcon,
  HeartIcon,
  MegaphoneIcon,
  MusicalNoteIcon,
  RocketLaunchIcon,
  SunIcon,
  TrophyIcon,
} from "@heroicons/react/24/solid";
import { LinkedInLogo, Logo } from "@huglead/ui";
import type { ComponentType, SVGProps } from "react";
import { PostAvatar } from "../../kit/PostCard";
import type { CardTexture } from "../../video";
import { asker, message, NOISE_RATIO, NOISE_SHEET, question, QUESTION, REPLY } from "./cast";

const QUESTION_WIDTH = 2000;

function QuestionFace() {
  return (
    <div className="flex size-full flex-col justify-center gap-9 px-28 font-sans text-fg">
      <div className="flex items-center gap-8">
        <PostAvatar className="size-40" post={asker} />
        <span className="text-[76px]/none font-semibold tracking-tight">{asker.author}</span>
        <LinkedInLogo className="ml-auto size-24" />
      </div>
      <p className="text-[178px]/[196px] font-medium tracking-tighter text-balance">{question}</p>
    </div>
  );
}

/** One css pixel of the product's message, in pixels of the reply texture. */
export const REPLY_PIXEL = 6;
const REPLY_WIDTH = 282;

function ReplyFace() {
  return (
    <div className="size-full font-sans text-white">
      <div
        className="origin-top-left px-3.5 py-3 text-sm/5.5 whitespace-pre-line"
        style={{ transform: `scale(${REPLY_PIXEL})`, width: REPLY_WIDTH }}
      >
        {message.text}
      </div>
    </div>
  );
}

interface NoiseDesign {
  bars: readonly number[];
  color: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  kind: "big" | "photo" | "post";
}

const designs: readonly NoiseDesign[] = [
  { bars: [82, 58], color: "#f2a91f", Icon: TrophyIcon, kind: "post" },
  { bars: [], color: "#1f6bff", Icon: HandThumbUpIcon, kind: "big" },
  { bars: [70], color: "#ffb347", Icon: SunIcon, kind: "photo" },
  { bars: [90, 76, 44], color: "#8b5cf6", Icon: MegaphoneIcon, kind: "post" },
  { bars: [], color: "#f0483e", Icon: HeartIcon, kind: "big" },
  { bars: [64, 86], color: "#ff7a45", Icon: FireIcon, kind: "post" },
  { bars: [52], color: "#7cc4a4", Icon: CameraIcon, kind: "photo" },
  { bars: [88, 40], color: "#0ea37a", Icon: ChartBarIcon, kind: "post" },
  { bars: [], color: "#ff5f8f", Icon: CakeIcon, kind: "big" },
  { bars: [74, 90, 60], color: "#ec5a9b", Icon: GiftIcon, kind: "post" },
  { bars: [], color: "#f2a91f", Icon: RocketLaunchIcon, kind: "big" },
  { bars: [84, 50], color: "#3b82f6", Icon: MusicalNoteIcon, kind: "post" },
];

const CELL = 620;

function Bars({ bars }: Readonly<{ bars: readonly number[] }>) {
  return bars.map((width) => (
    <span className="h-9 rounded-full bg-[#aab9d6]" key={width} style={{ width: `${width}%` }} />
  ));
}

function NoiseFace({ bars, color, Icon, kind }: Readonly<NoiseDesign>) {
  if (kind === "big") {
    return (
      <div className="flex size-full items-center justify-center">
        <Icon className="size-64" style={{ color }} />
      </div>
    );
  }

  if (kind === "photo") {
    return (
      <div className="flex size-full flex-col justify-center gap-6 px-12">
        <svg className="h-52 w-full" preserveAspectRatio="xMidYMid slice" viewBox="0 0 520 208">
          <defs>
            <clipPath id={`frame-${color}`}>
              <rect height="208" rx="36" width="520" />
            </clipPath>
          </defs>
          <g clipPath={`url(#frame-${color})`}>
            <rect fill={color} height="208" width="520" />
            <circle cx="390" cy="66" fill="#fff4d6" r="32" />
            <path d="M-10 220 L150 70 L260 176 L350 96 L540 230 Z" fill="#2f4f8f" />
            <path d="M-10 220 L90 128 L230 220 Z" fill="#23407a" />
          </g>
        </svg>
        <Bars bars={bars} />
      </div>
    );
  }

  return (
    <div className="flex size-full items-center gap-9 px-12">
      <span
        className="flex size-40 shrink-0 items-center justify-center rounded-[44px] text-white"
        style={{ backgroundColor: color }}
      >
        <Icon className="size-24" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-7">
        <Bars bars={bars} />
      </span>
    </div>
  );
}

function NoiseSheet() {
  return (
    <div className="grid size-full grid-cols-4 grid-rows-3">
      {designs.map((design) => (
        <NoiseFace key={`${design.color}-${design.kind}-${design.bars.length}`} {...design} />
      ))}
    </div>
  );
}

function sheet(body: { height: number; width: number }, width: number) {
  return { height: Math.round((width * body.height) / body.width), width };
}

function LogoFace() {
  return <Logo className="size-full text-white" />;
}

export const textures: Record<"logo" | "noise" | "question" | "reply", CardTexture> = {
  logo: { component: LogoFace, height: 512, width: 512 },
  noise: {
    component: NoiseSheet,
    height: Math.round(CELL / NOISE_RATIO) * NOISE_SHEET.rows,
    width: CELL * NOISE_SHEET.columns,
  },
  question: { component: QuestionFace, ...sheet(QUESTION, QUESTION_WIDTH) },
  reply: { component: ReplyFace, ...sheet(REPLY, REPLY_WIDTH * REPLY_PIXEL) },
};
