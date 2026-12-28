import { LinkedInLogo, Text } from "@huglead/ui";
import { PreviewLeadRow } from "@web/components/leads/PreviewLeadRow";
import { Img } from "remotion";
import { organization } from "../../fixtures";
import { ease, lerp, progress } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { ProductStage } from "../../product/ProductStage";
import { refuseInteraction } from "../../product/refuse-interaction";
import { publicPost, RACHEL } from "./cast";
import { carryAt, useFormat } from "./format";
import { along, glide } from "./path";
import { PhotosInFrame, useFound } from "./Photos";
import { mix, Sheet, type Rect } from "./Sheet";
import { at, clicked, part, TAKE } from "./timeline";

const FACE = { from: 36, to: 46 } as const;
const HEAD = { inset: 24, top: 22 } as const;
const GROW = 7;

function lineMask(seconds: number): string {
  const edge = lerp(
    -20,
    125,
    progress(seconds, { at: at.words, duration: 1.05, easing: ease.travel }),
  );
  return `linear-gradient(172deg, black ${edge - 24}%, transparent ${edge}%)`;
}

export function Person() {
  const seconds = useSeconds();
  const picked = progress(seconds, { at: clicked.pick - 0.05, duration: 0.45 });
  const lead = useFound()[RACHEL];
  const format = useFormat();
  const { card, post, row } = format;

  if (picked === 0 || seconds > at.sent || lead === undefined) {
    return null;
  }

  const open = progress(seconds, { at: at.open, duration: TAKE.open, easing: glide });
  const { scale, x, y } = along(format.postPath, seconds);
  const lifted: Rect = {
    height: row.height + 2 * GROW * picked,
    radius: 16,
    width: card.width + 2 * GROW * picked,
    x: card.left - GROW * picked,
    y: row.top + RACHEL * row.height - GROW * picked,
  };
  const { height, radius, width, ...place } = mix(lifted, { ...post, x, y }, open);
  const asked = progress(seconds, { at: at.ask, duration: 1, easing: ease.travel });
  const face = {
    size: lerp(FACE.from, FACE.to, open),
    x: lerp(row.side + GROW * picked, HEAD.inset, open),
    y: lerp(row.pad + GROW * picked, HEAD.top, open),
  };
  const plain = progress(seconds, { at: at.open - 0.16, duration: 0.18, easing: ease.linear });
  const size = face.size / FACE.from;

  return (
    <Sheet
      height={height}
      lift={0.8 + 0.2 * picked}
      light={{ angle: 6, reach: 1 - asked * 0.57, shade: 0.85 * asked }}
      opacity={part(picked, 0, 0.05)}
      radius={radius}
      scale={lerp(1, scale, open)}
      width={width}
      x={place.x + carryAt(format, seconds) * open}
      y={place.y}
    >
      <div
        className="absolute"
        style={{
          left: row.side + GROW * picked,
          opacity: 1 - plain,
          top: GROW * picked,
          width: card.width - 2 * row.side,
        }}
      >
        {plain < 1 ? (
          <ProductStage width={card.width - 2 * row.side}>
            <PhotosInFrame>
              <ul>
                <PreviewLeadRow
                  lead={lead}
                  onChanged={refuseInteraction}
                  organizationId={organization.id}
                />
              </ul>
            </PhotosInFrame>
          </ProductStage>
        ) : null}
      </div>

      {plain > 0 ? (
        <>
          <div
            className="absolute top-0 left-0 origin-top-left"
            style={{ transform: `translate(${face.x}px, ${face.y}px) scale(${size})` }}
          >
            <Img
              alt=""
              className="absolute size-9 max-w-none rounded-full object-cover outline -outline-offset-1 outline-border-sky"
              src={publicPost.portrait}
            />
            <Text className="absolute left-12 text-card/5.5 font-medium whitespace-nowrap">
              {publicPost.person}
            </Text>
          </div>
          <Text
            className="absolute flex items-center gap-1.5 text-label/5 whitespace-nowrap text-fg-soft"
            style={{ left: 85, opacity: part(open, 0.62, 0.92), top: 50 }}
          >
            <LinkedInLogo className="size-3.5 shrink-0" />
            {publicPost.source}
          </Text>
        </>
      ) : null}

      <Text
        className="absolute text-[21px]/[28px] tracking-heading"
        style={{ left: HEAD.inset, maskImage: lineMask(seconds), top: 88, width: 236 }}
      >
        <span className="block" style={{ opacity: lerp(1, 0.72, asked) }}>
          {publicPost.story}
        </span>
        <span className="block">{publicPost.ask}</span>
      </Text>
    </Sheet>
  );
}
