import { cn, LinkedInLogo, Wordmark, XLogo } from "@huglead/ui";
import { MessageBubble } from "@web/components/leads/MessageBubble";
import type { CSSProperties } from "react";
import { PostAvatar } from "../../kit/PostCard";
import { CopyButton } from "../../product/MessageCard";
import { ProductStage } from "../../product/ProductStage";
import {
  BUBBLE_HEIGHT,
  BUBBLE_SCALE,
  BUTTON,
  BUTTON_SCALE,
  CARD,
  LINE_HEIGHT,
} from "./card-layout";
import type { Line } from "./script";
import type { CardState } from "./timeline";

const EDGES = [-5, -3, -1, 1, 3, 5];

interface PostFaceProps {
  line: Line;
  marked: number;
}

function PostFace({ line, marked }: Readonly<PostFaceProps>) {
  const { ask, intro, lead } = line;
  const { name } = lead.details;
  const Logo = lead.source === "x" ? XLogo : LinkedInLogo;

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-27 items-center gap-7 pl-7">
        <PostAvatar
          className="size-27 text-5xl"
          post={{ author: name, portrait: lead.post?.portrait }}
        />
        <span className="flex-1 text-[54px] font-semibold tracking-tight">{name}</span>
        <Logo className="size-18" />
      </div>
      <p
        className="my-auto text-[108px] font-medium tracking-[-0.03em] whitespace-nowrap"
        style={{ lineHeight: `${LINE_HEIGHT}px` }}
      >
        {intro}
        <br />
        <span
          className="bg-linear-to-r from-[#ffe45c] to-[#ffe45c] bg-no-repeat"
          style={{ backgroundPosition: "0 60%", backgroundSize: `${marked * 100}% 88%` }}
        >
          {ask}
        </span>
      </p>
    </div>
  );
}

interface MessageFaceProps {
  copied: boolean;
  line: Line;
  press: number;
}

function MessageFace({ copied, line, press }: Readonly<MessageFaceProps>) {
  return (
    <div className="flex h-full flex-col justify-between">
      <div className="flex h-27 items-center justify-between">
        <Wordmark className="h-27 text-fg" />
        <div style={{ height: BUTTON.height * BUTTON_SCALE, width: BUTTON.width * BUTTON_SCALE }}>
          <ProductStage scale={BUTTON_SCALE} width={BUTTON.width}>
            <CopyButton copied={copied} press={press} />
          </ProductStage>
        </div>
      </div>
      <div style={{ height: BUBBLE_HEIGHT * BUBBLE_SCALE }}>
        <ProductStage scale={BUBBLE_SCALE} width={(CARD.width - 2 * CARD.padding) / BUBBLE_SCALE}>
          <MessageBubble message={{ subject: null, text: line.reply }} />
        </ProductStage>
      </div>
    </div>
  );
}

interface FlipCardProps {
  press: number;
  state: CardState;
}

const side = cn("absolute inset-0 rounded-[56px] backface-hidden");

export function FlipCard({ press, state }: Readonly<FlipCardProps>) {
  const { copied, flip, lean, line, marked, scale, x, y } = state;
  const swing = Math.sin(flip * Math.PI);
  const face: CSSProperties = {
    boxShadow: `0 0 0 1.5px rgb(28 60 122 / 0.08), 0 14px 30px -8px rgb(12 34 78 / 0.18), 0 ${60 + 20 * swing}px ${110 + 30 * swing}px -24px rgb(12 34 78 / 0.42)`,
    padding: CARD.padding,
  };

  return (
    <div
      className="absolute"
      style={{
        height: CARD.height,
        left: CARD.x - CARD.width / 2,
        perspective: 2400,
        top: CARD.y - CARD.height / 2,
        transform: `translate(${x}px, ${y}px) scale(${scale})`,
        width: CARD.width,
      }}
    >
      <div
        className="absolute inset-0 transform-3d"
        style={{ transform: `rotateZ(${lean}deg) rotateY(${flip * 180}deg)` }}
      >
        {EDGES.map((depth) => (
          <div
            className="absolute inset-0 rounded-[56px] bg-[#dbe2ee]"
            key={depth}
            style={{
              transform: `translateZ(${depth}px)`,
              visibility: swing > 0.01 ? "visible" : "hidden",
            }}
          />
        ))}
        <div className={cn(side, "bg-bg")} style={{ ...face, transform: "translateZ(6px)" }}>
          <PostFace line={line} marked={marked} />
        </div>
        <div
          className={cn(side, "bg-bg")}
          style={{ ...face, transform: "rotateY(180deg) translateZ(6px)" }}
        >
          <MessageFace copied={copied} line={line} press={press} />
        </div>
      </div>
    </div>
  );
}
