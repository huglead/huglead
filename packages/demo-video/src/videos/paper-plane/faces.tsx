import { cn, LinkedInLogo, Logo } from "@huglead/ui";
import type { ReactNode } from "react";
import { AbsoluteFill, Img, random } from "remotion";
import { leads } from "../../fixtures";
import { lerp } from "../../kit/math/motion";
import type { CardTexture } from "../../video";
import { SHEET } from "./plane";
import { CELL, COLUMNS, POST, ROWS, slips, type Slip } from "./slips";

const SHARED_WORDS = "route spreadsheet";
const SHARP = 2;
const SLIP_SHARP = 1.5;

type Ink = "mark" | "words";

function Marker() {
  return (
    <svg
      className="absolute -inset-x-3 top-1.5 h-[94%] w-[calc(100%+1.5rem)]"
      preserveAspectRatio="none"
      viewBox="0 0 100 20"
    >
      <path
        d="M0.9 2.2 C12 0.9 30 1.7 52 1.1 S88 1.3 99.4 0.6 C98.6 5 99.6 9 98.9 13 C98.7 16 99.2 17.4 98.4 18.9 C80 19.6 61 18.6 40 19.3 S12 18.9 0.5 19.5 C1.2 15 0.2 11 1.1 7 Z"
        fill="#ffdf3d"
      />
      <path
        d="M1 15.5 C30 14.6 70 16.2 99 14.9 L98.6 18.9 C70 19.4 30 18.7 0.6 19.4 Z"
        fill="#f7cf1d"
      />
    </svg>
  );
}

function Words({ ink, text }: Readonly<{ ink: Ink; text: string }>) {
  const start = text.indexOf(SHARED_WORDS);
  const words = cn("relative", ink === "mark" && "text-transparent");

  return (
    <p
      className={cn("text-[92px]/[112px] font-medium tracking-heading whitespace-pre-line", words)}
    >
      {text.slice(0, start)}
      <span className="relative inline-block">
        {ink === "mark" ? <Marker /> : null}
        {SHARED_WORDS}
      </span>
      {text.slice(start + SHARED_WORDS.length)}
    </p>
  );
}

interface EnlargedProps {
  children: ReactNode;
  className?: string;
  height: number;
  scale: number;
  width: number;
}

function Enlarged({ children, className, height, scale, width }: Readonly<EnlargedProps>) {
  return (
    <div
      className={cn("absolute top-0 left-0 origin-top-left font-sans text-fg", className)}
      style={{ height, transform: `scale(${scale})`, width }}
    >
      {children}
    </div>
  );
}

function PostFace({ ink }: Readonly<{ ink: Ink }>) {
  const { post } = leads.rachel;

  if (post === null) {
    return null;
  }

  return (
    <Enlarged
      className={cn("px-20 pt-16", ink === "words" && "bg-[#fffdf8]")}
      height={POST.height}
      scale={SHARP}
      width={POST.width}
    >
      <div className={cn("mb-8 flex items-center gap-7", ink === "mark" && "invisible")}>
        <Img alt="" className="size-27 rounded-full object-cover" src={post.portrait ?? ""} />
        <span className="text-[50px]/[60px] font-semibold tracking-heading">{post.author}</span>
        <LinkedInLogo className="ml-auto size-18" />
      </div>
      <Words ink={ink} text={post.text} />
    </Enlarged>
  );
}

function LetterFace({ ink }: Readonly<{ ink: Ink }>) {
  const [message] = leads.rachel.details.messages;

  return (
    <Enlarged className="pt-15.5 pl-22" height={SHEET.height} scale={SHARP} width={SHEET.width}>
      <div className="w-[930px]">
        <Words ink={ink} text={message?.text ?? ""} />
      </div>
    </Enlarged>
  );
}

function tornEdge(slip: Pick<Slip, "height" | "index" | "width">, inset: number): string {
  const { height, index, width } = slip;
  const left = (CELL.width - width) / 2;
  const top = (CELL.height - height) / 2;
  const steps = 64;
  const isTornTop = index % 3 === 0;
  const jag = (edge: string, step: number) => {
    const rough = random(`${edge}-${index}-${step}`) * 5;
    const slow = 5 * Math.sin(step * 0.31 + index) + 4 * Math.sin(step * 0.83 + index * 2);
    return rough + slow + inset * (0.5 + 1.2 * random(`${edge}-fibre-${index}-${step}`));
  };
  const bottom = Array.from({ length: steps + 1 }, (_, step) => [
    left + width - (step / steps) * width,
    top + height - 9 - jag("bottom", step),
  ]);
  const upper = Array.from({ length: steps + 1 }, (_, step) => [
    left + (step / steps) * width,
    isTornTop ? top + 9 + jag("top", step) : top,
  ]);
  return `polygon(${[...upper, ...bottom].map(([x = 0, y = 0]) => `${x}px ${y}px`).join(", ")})`;
}

const PAPERS = [
  "#fffdf8",
  "#fdf6e6",
  "#ffffff",
  "#fbe9e2",
  "#fffdf8",
  "#e9f0e2",
  "#fdf6e6",
  "#fffdf8",
  "#e7eefb",
];
const DOTS = ["#c9d3e4", "#e7c9b8", "#c4d6c4", "#d8cbe4", "#e6d5a8"];

const DOODLES = [
  "M30 34 h48 v28 a18 18 0 0 1 -18 18 h-12 a18 18 0 0 1 -18 -18 z M78 40 h8 a9 9 0 0 1 0 20 h-8 M42 24 q-6 -7 0 -13 M54 24 q-6 -7 0 -13 M66 24 q-6 -7 0 -13",
  "M14 54 a46 42 0 0 1 92 0 q-10 -10 -19 0 q-9 -10 -18 0 q-9 -10 -18 0 q-9 -10 -18 0 q-9 -10 -19 0 M60 12 v-6 M60 50 v34 a8 8 0 0 1 -16 0",
  "M60 34 a17 17 0 1 0 .1 0 M60 24 v-14 M60 78 v14 M33 51 h-14 M87 51 h14 M41 32 l-10 -10 M79 32 l10 -10 M41 70 l-10 10 M79 70 l10 10",
  "M34 76 a18 18 0 1 1 .1 0 M88 76 a18 18 0 1 1 .1 0 M34 58 l16 -28 h24 l14 28 M50 30 l12 28 h-28 M62 58 l14 -28 M44 30 h12 M74 20 h10",
  "M36 90 q-14 -30 2 -44 l-4 -20 16 11 q10 -3 20 0 l16 -11 -4 20 q16 14 2 44 z M50 58 v3 M70 58 v3 M56 69 q4 5 8 0 M84 84 q22 -4 14 -26",
  "M60 86 C10 54 26 18 46 22 q10 2 14 14 q4 -12 14 -14 C94 18 110 54 60 86 z",
];

function Bar({ tone = "#d5dbe5", width }: Readonly<{ tone?: string; width: string }>) {
  return <div className="h-4.5 rounded-full" style={{ backgroundColor: tone, width }} />;
}

function SlipContent({ index, kind }: Readonly<Pick<Slip, "index" | "kind">>) {
  const dot = DOTS[index % DOTS.length] ?? "#c9d3e4";
  const chance = (what: string) => random(`face-${what}-${index}`);
  const share = (what: string, from: number, to: number) =>
    `${(lerp(from, to, chance(what)) * 100).toFixed(0)}%`;

  switch (kind) {
    case "bars": {
      return (
        <div className="flex h-full flex-col gap-4">
          <div className="flex items-center gap-3.5">
            <div className="size-12 rounded-full" style={{ backgroundColor: dot }} />
            <Bar tone="#a9b3c3" width={share("name", 0.3, 0.45)} />
          </div>
          <Bar width={share("a", 0.85, 1)} />
          <Bar width={share("b", 0.75, 0.95)} />
          <Bar width={share("c", 0.35, 0.65)} />
        </div>
      );
    }
    case "photo": {
      return (
        <div className="flex h-full gap-4 pb-2">
          <svg
            className="h-full w-[52%] rounded-lg"
            preserveAspectRatio="xMidYMid slice"
            viewBox="0 0 120 120"
          >
            <rect fill={dot} height="120" opacity="0.55" width="120" />
            <circle cx={36 + 50 * chance("sun")} cy="36" fill="#fffaf0" r="14" />
            <path d="M0 92 L34 54 L60 82 L82 60 L120 96 V120 H0 Z" fill="#8fa0b8" opacity="0.7" />
          </svg>
          <div className="flex flex-1 flex-col gap-3.5 pt-2">
            <Bar tone="#a9b3c3" width="80%" />
            <Bar width="100%" />
            <Bar width={share("d", 0.4, 0.8)} />
          </div>
        </div>
      );
    }
    case "doodle": {
      return (
        <svg className="mx-auto h-full" fill="none" viewBox="0 0 120 100">
          <path
            d={DOODLES[Math.floor(index / 6) % DOODLES.length]}
            stroke="#56627a"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="3.6"
          />
        </svg>
      );
    }
    case "scribble": {
      return (
        <svg className="size-full" fill="none" viewBox="0 0 320 170">
          {[26, 66, 106].map((y, line) => (
            <path
              d={`M8 ${y} ${Array.from({ length: line === 2 ? 11 : 21 }, (_, step) => {
                const rise = 5 + 12 * random(`pen-${index}-${line}-${step}`);
                return `q3.5 ${step % 2 === 0 ? -rise : rise} ${step % 5 === 4 ? 20 : 13} 0`;
              }).join(" ")}`}
              key={y}
              stroke="#6f7c94"
              strokeLinecap="round"
              strokeWidth="3.4"
            />
          ))}
        </svg>
      );
    }
  }
}

function SlipAtlas({ isMask }: Readonly<{ isMask: boolean }>) {
  return (
    <Enlarged
      className={isMask ? "bg-black" : undefined}
      height={ROWS * CELL.height}
      scale={isMask ? 1 : SLIP_SHARP}
      width={COLUMNS * CELL.width}
    >
      {slips.map((slip) => {
        const paper = PAPERS[slip.index % PAPERS.length];
        return (
          <div
            className="absolute"
            key={slip.index}
            style={{
              ...CELL,
              backgroundColor: isMask ? undefined : "#ffffff",
              left: (slip.index % COLUMNS) * CELL.width,
              top: Math.floor(slip.index / COLUMNS) * CELL.height,
            }}
          >
            <AbsoluteFill
              style={{
                backgroundColor: isMask ? "#ffffff" : paper,
                clipPath: tornEdge(slip, isMask ? 0 : 5),
              }}
            />
            {isMask ? null : (
              <div
                className="absolute px-7 py-6.5"
                style={{
                  height: slip.height,
                  left: (CELL.width - slip.width) / 2,
                  top: (CELL.height - slip.height) / 2,
                  width: slip.width,
                }}
              >
                <SlipContent index={slip.index} kind={slip.kind} />
              </div>
            )}
          </div>
        );
      })}
    </Enlarged>
  );
}

export const BARREL = { height: 760, width: 1130 };

function BarrelPrint() {
  return (
    <AbsoluteFill className="justify-around bg-accent font-sans text-white">
      {["front", "back"].map((side) => (
        <div className="flex items-center gap-8 pl-52" key={side}>
          <Logo className="size-44" />
          <span className="text-[176px]/[200px] font-semibold tracking-display">Huglead</span>
        </div>
      ))}
    </AbsoluteFill>
  );
}

export const LINES = { count: 4, first: 118, pitch: 112 } as const;

export const textures = {
  barrel: { component: BarrelPrint, ...BARREL },
  letter: {
    component: () => <LetterFace ink="words" />,
    height: SHEET.height * SHARP,
    width: SHEET.width * SHARP,
  },
  letterMark: {
    component: () => <LetterFace ink="mark" />,
    height: SHEET.height * SHARP,
    width: SHEET.width * SHARP,
  },
  post: {
    component: () => <PostFace ink="words" />,
    height: POST.height * SHARP,
    width: POST.width * SHARP,
  },
  postMark: {
    component: () => <PostFace ink="mark" />,
    height: POST.height * SHARP,
    width: POST.width * SHARP,
  },
  slips: {
    component: () => <SlipAtlas isMask={false} />,
    height: ROWS * CELL.height * SLIP_SHARP,
    width: COLUMNS * CELL.width * SLIP_SHARP,
  },
  slipCuts: {
    component: () => <SlipAtlas isMask />,
    height: ROWS * CELL.height,
    width: COLUMNS * CELL.width,
  },
} satisfies Record<string, CardTexture>;
