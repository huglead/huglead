import { Text } from "@huglead/ui";
import { LoadingRing } from "@web/components/LoadingRing";
import type { CSSProperties } from "react";
import { ease, lerp, progress } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { ProductStage } from "../../product/ProductStage";
import { RACHEL } from "./cast";
import { carryAt, riseAt, useFormat } from "./format";
import { glide, swell } from "./path";
import { PhotosInFrame, useFound } from "./Photos";
import { Row } from "./Row";
import { Sheet } from "./Sheet";
import { at, clicked, part, TAKE } from "./timeline";
import { StepHead, WebsiteForm } from "./Website";

/** First light already touches the near end of the card. */
const DAWN = 0.7;

interface SpinnerStyle extends CSSProperties {
  "--spin": string;
}

function RunningLine({ rows }: Readonly<{ rows: number }>) {
  const { card, row } = useFormat();
  const pad = row.top * Math.min(1, rows);
  const style: SpinnerStyle = { "--spin": `${((useSeconds() - at.search) * 400) % 360}deg` };

  return (
    <div
      className="absolute flex items-center gap-3"
      style={{ height: card.line - pad, left: row.face.x, top: pad + rows * row.height }}
    >
      <span className="flex w-9 justify-center [&_.animate-spinner]:rotate-(--spin)" style={style}>
        <LoadingRing size="sm" />
      </span>
      <Text className="font-medium">Looking for leads</Text>
    </div>
  );
}

export function Found() {
  const seconds = useSeconds();
  const format = useFormat();
  const { card, isPhone, rise, row } = format;
  const found = useFound();
  const isNextDay = seconds > at.home;
  const picked = progress(seconds, { at: clicked.pick - 0.05, duration: 0.45 });
  const shaded = progress(seconds, {
    at: clicked.pick - 0.05,
    duration: 0.75,
    easing: swell,
  });
  const gone = progress(seconds, { at: at.open + 0.05, duration: 0.7, easing: ease.travel });
  const searched = isNextDay
    ? 0
    : progress(seconds, { at: clicked.analyze + 0.02, duration: 0.55, easing: ease.travel });
  const widened = isNextDay
    ? 0
    : progress(seconds, { at: clicked.analyze, duration: TAKE.search, easing: glide });
  const width = lerp(card.formWidth, card.width, widened);
  const landed = at.rows.map((time) => progress(seconds, { at: time, duration: 0.6 }));
  const rows = landed.reduce((sum, amount) => sum + amount, 0);

  if (!isNextDay && gone === 1) {
    return null;
  }

  const head = isNextDay
    ? progress(seconds, { at: at.home + 1.5, duration: 0.8, easing: ease.linear })
    : 1 - part(searched, 0.1, 0.8);
  const sunrise = isNextDay
    ? DAWN
    : lerp(DAWN, 1, progress(seconds, { at: clicked.analyze, duration: 1.5, easing: ease.travel }));
  const light =
    isNextDay || seconds < clicked.pick - 0.1
      ? { angle: 112, reach: sunrise, shade: 1 }
      : { angle: 90, reach: 1 - shaded * 1.4, shade: 0.8 };

  const above = isNextDay
    ? { x: carryAt(format, seconds), y: riseAt(format, seconds) - rise }
    : { x: 0, y: 0 };

  return (
    <>
      {searched < 1 ? <StepHead opacity={head} {...above} /> : null}
      <Sheet
        height={lerp(card.form, card.line + rows * row.height, searched)}
        lift={0.7}
        light={light}
        opacity={isNextDay ? 1 : 1 - gone}
        radius={card.radius}
        width={width}
        x={above.x - width / 2}
        y={above.y + (isNextDay ? 0 : gone * 70)}
      >
        {searched < 0.6 ? (
          <div
            style={{
              opacity: 1 - part(searched, 0, 0.5),
              transform: `translateX(${(width - card.formWidth) / 2}px)`,
            }}
          >
            <WebsiteForm />
          </div>
        ) : null}
        <div className="absolute inset-0" style={{ opacity: part(searched, 0.45, 1) }}>
          <ProductStage phone={isPhone} showScore width={card.width}>
            <PhotosInFrame>
              {found.map((lead, index) => {
                const shown = isNextDay ? 0 : (landed[index] ?? 0);

                return shown === 0 ? null : (
                  <div
                    className="absolute inset-x-0"
                    key={lead.id}
                    style={{
                      clipPath: `inset(-1px 0 ${(1 - shown) * 100}% 0)`,
                      opacity: index === RACHEL && picked > 0 ? 0 : part(shown, 0.3, 0.95),
                      top: row.top + index * row.height,
                    }}
                  >
                    <div className="absolute inset-x-0 bottom-0 h-px bg-border" />
                    <Row lead={lead} />
                  </div>
                );
              })}
            </PhotosInFrame>
            {searched > 0 ? <RunningLine rows={rows} /> : null}
          </ProductStage>
        </div>
      </Sheet>
    </>
  );
}
