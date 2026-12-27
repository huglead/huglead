import { LinkedInLogo, Text } from "@huglead/ui";
import { PreviewLeadRow } from "@web/components/leads/PreviewLeadRow";
import { initialsOf } from "@web/lib/initials";
import { Img } from "remotion";
import { organization } from "../../fixtures";
import { ease, lerp, progress } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { ProductStage } from "../../product/ProductStage";
import { refuseInteraction } from "../../product/refuse-interaction";
import { found, publicPost, RACHEL } from "./cast";
import { along, glide } from "./path";
import { mix, Sheet, type Rect } from "./Sheet";
import { at, CARD, carryAt, clicked, part, POST, POST_PATH, ROW, TAKE } from "./timeline";

const FACE = { from: 36, to: 46 } as const;
const HEAD = { inset: 24, top: 22 } as const;
const GROW = 7;

const row: Rect = {
  height: ROW.height,
  radius: 16,
  width: CARD.width,
  x: -CARD.width / 2,
  y: ROW.top + RACHEL * ROW.height,
};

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
  const lead = found[RACHEL];

  if (picked === 0 || seconds > at.sent || lead === undefined) {
    return null;
  }

  const open = progress(seconds, { at: at.open, duration: TAKE.open, easing: glide });
  const { scale, x, y } = along(POST_PATH, seconds);
  const lifted: Rect = {
    height: row.height + 2 * GROW * picked,
    radius: row.radius,
    width: row.width + 2 * GROW * picked,
    x: row.x - GROW * picked,
    y: row.y - GROW * picked,
  };
  const { height, radius, width, ...place } = mix(lifted, { ...POST, x, y }, open);
  const asked = progress(seconds, { at: at.ask, duration: 1, easing: ease.travel });
  const face = {
    size: lerp(FACE.from, FACE.to, open),
    x: lerp(ROW.side + GROW * picked, HEAD.inset, open),
    y: lerp(ROW.pad + GROW * picked, HEAD.top, open),
  };
  const turned = part(open, 0.16, 0.5);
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
      x={place.x + carryAt(seconds) * open}
      y={place.y}
    >
      <div
        className="absolute"
        style={{
          left: ROW.side + GROW * picked,
          opacity: 1 - plain,
          top: GROW * picked,
          width: CARD.width - 2 * ROW.side,
        }}
      >
        {plain < 1 ? (
          <ProductStage width={CARD.width - 2 * ROW.side}>
            <ul>
              <PreviewLeadRow
                lead={lead}
                onChanged={refuseInteraction}
                organizationId={organization.id}
              />
            </ul>
          </ProductStage>
        ) : null}
      </div>

      {plain > 0 ? (
        <>
          <div
            className="absolute top-0 left-0 origin-top-left"
            style={{ transform: `translate(${face.x}px, ${face.y}px) scale(${size})` }}
          >
            <span className="absolute grid size-9 place-items-center rounded-full bg-accent-tint text-xs font-medium text-accent-ink">
              <span
                className="[text-box:trim-both_cap_alphabetic]"
                style={{ opacity: 1 - part(open, 0.04, 0.18) }}
              >
                {initialsOf(publicPost.person)}
              </span>
            </span>
            <Img
              alt=""
              className="absolute size-9 max-w-none rounded-full object-cover"
              src={publicPost.portrait}
              style={{ opacity: turned }}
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
