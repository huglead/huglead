import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { leads } from "../../fixtures";
import { Backdrop } from "../../kit/Backdrop";
import { Camera } from "../../kit/Camera";
import { Cursor } from "../../kit/Cursor";
import { Lift } from "../../kit/Lift";
import { cameraAt } from "../../kit/math/camera";
import { clickTime, cursorAt } from "../../kit/math/cursor";
import { ease, lerp, pressAt, progress, springAt } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { MessageCard } from "../../product/MessageCard";
import { ProductStage } from "../../product/ProductStage";
import type { DemoVideo } from "../../video";
import type { PropName } from "./geometry";
import { Belts, Scanner } from "./machine";
import {
  BackParcel,
  Kraft,
  KRAFT_SHEET,
  KraftInsideSheet,
  KraftSheet,
  Lid,
  Parcel,
} from "./parcels";
import {
  BACK,
  backBeltAt,
  backRowAt,
  basketAt,
  beats,
  beltAt,
  BLUR,
  boneAt,
  BOX,
  boxesAt,
  CARD,
  CARD_AT,
  drainAt,
  DURATION,
  FIELD,
  ID,
  SEAM,
  SHOTS,
  STOPS,
  type PlacedBox,
  type PropPose,
} from "./timeline";
import type { XrayObject } from "./xray-rig";
import { XrayLayer } from "./XrayLayer";

const [message] = leads.rachel.details.messages;
const FLAP = { closed: 58, open: 116 } as const;

function yesAt(seconds: number): number {
  return (
    progress(seconds, { at: beats.verdict, duration: 0.6, easing: ease.travel }) -
    progress(seconds, { at: beats.leaveField + 0.7, duration: 0.6, easing: ease.travel })
  );
}

function xrayObjects(seconds: number, boxes: readonly PlacedBox[]): XrayObject[] {
  const inField = boxes.filter(
    ({ left, width }) => left < FIELD.right + 20 && left + width > FIELD.left - 20,
  );
  const main = inField.flatMap((box): XrayObject[] => {
    const { id, key, lap, left, width } = box;
    const x = left + width / 2;
    const drain = key === "ask" ? 0 : drainAt(box, seconds);
    const shell: XrayObject = {
      drain,
      strength: key === "ask" ? 1 - 0.72 * yesAt(seconds) : 1,
      id: `shell-${id}`,
      prop: { height: BOX.height, width },
      x,
      y: BOX.y,
    };

    if (key === "ask") {
      return [shell, posed("basket", basketAt(seconds), x, 0)];
    }

    if (key === "bone") {
      return [shell, { ...posed("bone", boneAt(seconds, lap), x, drain), id: `prop-${id}` }];
    }

    const sway = Math.sin(left / 190) * 0.06;
    const prop: XrayObject = {
      drain,
      id: `prop-${id}`,
      prop: key,
      scale: 0.96,
      tilt: key === "trophy" ? [0.28, 0.3 + sway, -0.2 + sway] : [0.12, 0.1, 0.18 + sway],
      x: x + 14,
      y: BOX.y + (key === "trophy" ? 14 : 0),
      z: -120,
    };
    return [shell, prop];
  });
  const back = backRowAt(seconds)
    .filter(({ left, width }) => left < FIELD.right + 20 && left + width > FIELD.left - 20)
    .flatMap(({ id, left, prop, width }): XrayObject[] => {
      const x = left + width / 2;
      return [
        {
          drain: 0.9,
          strength: 0.5,
          id: `back-shell-${id}`,
          prop: { height: BACK.height, width },
          x,
          y: BACK.y,
        },
        {
          drain: 0.9,
          strength: 0.5,
          id: `back-${id}`,
          prop,
          tilt: [0.3, 0.4, 0.3],
          x,
          y: BACK.y - 96,
          z: -120,
        },
      ];
    });

  return [...main, ...back];
}

function posed(prop: PropName, pose: PropPose, x: number, drain: number): XrayObject {
  const { pitch, roll, scale, shift, yaw } = pose;
  return {
    drain,
    id: prop,
    prop,
    scale,
    tilt: [pitch, yaw, roll],
    x: x + shift,
    y: BOX.y + 6,
    z: -122,
  };
}

interface FlapProps {
  angle: number;
  side: "left" | "right";
  width: number;
}

function Flap({ angle, side, width }: Readonly<FlapProps>) {
  const isLeft = side === "left";

  return (
    <div
      className={cn("absolute inset-y-0", isLeft ? "left-0" : "right-0")}
      style={{
        transform: `rotateY(${(isLeft ? -1 : 1) * angle}deg)`,
        transformOrigin: isLeft ? "0 50%" : "100% 50%",
        width: isLeft ? SEAM : width - SEAM,
      }}
    >
      <Kraft sheet={angle < 90 ? "kraft" : "inside"} />
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: `linear-gradient(${isLeft ? 90 : 270}deg, rgb(70 40 10 / 0.42), rgb(70 40 10 / 0.05) 45%, rgb(255 236 206 / 0.2) 70%, rgb(255 236 206 / 0.5))`,
          boxShadow: `inset ${isLeft ? -5 : 5}px 0 0 #f0dcbc, inset 0 0 0 2px rgb(110 72 32 / 0.25)`,
        }}
      />
    </div>
  );
}

function Inside() {
  return (
    <div className="absolute inset-0 overflow-clip rounded-[10px]">
      <Kraft />
      <div className="absolute inset-0 shadow-[inset_0_3px_0_rgb(255_244_224/0.75)]" />
      <div className="absolute inset-3 overflow-clip rounded-[4px]">
        <Kraft sheet="inside" />
        <div
          className="absolute inset-0"
          style={{
            boxShadow:
              "inset 0 60px 70px -20px rgb(60 34 8 / 0.6), inset 0 0 60px rgb(60 34 8 / 0.5), inset 0 -10px 30px rgb(255 226 180 / 0.2)",
          }}
        />
      </div>
      <div className="absolute top-[70%] left-[27%] h-[17%] w-[52%] rounded-full bg-[#3a2006]/60 blur-2xl" />
    </div>
  );
}

interface RowProps {
  boxes: readonly PlacedBox[];
  seconds: number;
}

function ClosedRow({ boxes, seconds }: Readonly<RowProps>) {
  const highlight = progress(seconds, { at: beats.mark, duration: 0.6, easing: ease.travel });

  return (
    <div
      className="absolute overflow-clip"
      style={{ height: 2400, left: -900, top: -600, width: FIELD.left - 10 + 900 }}
    >
      <div className="absolute" style={{ left: 900, top: 600 }}>
        {boxes
          .filter(({ left }) => left < FIELD.left)
          .map(({ id, key, lap, left, width }) => (
            <Parcel key={id} left={left} width={width}>
              <div className="absolute inset-0 overflow-clip rounded-[10px]">
                <Lid
                  box={key}
                  highlight={key === "ask" && lap === 0 ? highlight : 0}
                  width={width}
                />
              </div>
            </Parcel>
          ))}
      </div>
    </div>
  );
}

function BeyondScanner({ children }: Readonly<{ children: ReactNode }>) {
  const from = FIELD.right + 10;

  return (
    <div
      className="absolute overflow-clip"
      style={{ height: 2400, left: from, top: -600, width: 4400 - from }}
    >
      <div className="absolute" style={{ left: -from, top: 600 }}>
        {children}
      </div>
    </div>
  );
}

interface FlapsProps extends Pick<PlacedBox, "left" | "width"> {
  seconds: number;
}

function Flaps({ left, seconds, width }: Readonly<FlapsProps>) {
  const swing = progress(seconds, {
    at: beats.leaveField + 0.12,
    duration: 0.6,
    easing: ease.travel,
  });

  return (
    <div
      className="absolute"
      style={{
        height: BOX.height,
        left,
        perspective: 2000,
        top: BOX.y - BOX.height / 2,
        width,
      }}
    >
      <Flap angle={FLAP.open} side="left" width={width} />
      <Flap angle={lerp(FLAP.closed, FLAP.open, swing)} side="right" width={width} />
    </div>
  );
}

const MOUTH = { x: 2520, y: 380 } as const;

function Message({ seconds }: Readonly<{ seconds: number }>) {
  const [, , copyStop] = STOPS;
  const click = copyStop === undefined ? 0 : clickTime(copyStop);

  if (message === undefined || seconds < beats.message || seconds > beats.grab + 0.75) {
    return null;
  }

  const rise = springAt(seconds, beats.message, "panel");
  const grabbed = cursorAt(STOPS, Math.max(seconds, beats.grab));
  const origin = cursorAt(STOPS, beats.grab);
  const pulled = progress(seconds, { at: beats.grab, duration: 0.5, easing: ease.travel });
  const height = CARD.height * CARD.scale;
  const width = CARD.width * CARD.scale;
  const idle = Math.sin((seconds - beats.message) * 1.9) * 7 * rise * (1 - pulled);

  return (
    <div
      className="absolute"
      style={{
        left: CARD_AT.left,
        opacity: progress(seconds, { at: beats.message, duration: 0.07 }),
        top: CARD_AT.top,
        transform: `translate(${grabbed.x - origin.x}px, ${grabbed.y - origin.y + idle}px) rotate(${pulled * 5}deg) scale(${lerp(0.16, 1, rise)})`,
        transformOrigin: `${MOUTH.x - CARD_AT.left}px ${MOUTH.y - CARD_AT.top}px`,
      }}
    >
      <Lift className="overflow-clip rounded-[56px]" height={rise}>
        <div style={{ height, width }}>
          <ProductStage scale={CARD.scale} width={CARD.width}>
            <div style={{ padding: CARD.padding }}>
              <MessageCard
                copied={seconds >= click}
                message={message}
                press={pressAt(seconds, click)}
              />
            </div>
          </ProductStage>
        </div>
      </Lift>
    </div>
  );
}

function sweepAt(seconds: number): number {
  const at = seconds < beats.jokeGo + 1 ? beats.jokeScan : beats.askScan;
  const amount = progress(seconds, { at, duration: 1.1, easing: ease.linear });
  return lerp(FIELD.left - 300, FIELD.right + 900, amount);
}

function XrayBelt() {
  const seconds = useSeconds();
  const boxes = boxesAt(seconds);
  const yes = yesAt(seconds);
  const buyer = boxes.find(
    ({ key, left, width }) =>
      key === "ask" && left + width > FIELD.right && seconds > beats.leaveField,
  );

  return (
    <Backdrop>
      <Camera drift={0} shots={SHOTS}>
        <Belts back={backBeltAt(seconds)} front={beltAt(seconds)} />
        {backRowAt(seconds).map(({ id, left, width }) => (
          <BackParcel key={id} left={left} width={width} />
        ))}
        <ClosedRow boxes={boxes} seconds={seconds} />
        {buyer === undefined ? null : (
          <BeyondScanner>
            <Parcel left={buyer.left} width={buyer.width}>
              <Inside />
            </Parcel>
            <Flaps left={buyer.left} seconds={seconds} width={buyer.width} />
          </BeyondScanner>
        )}
      </Camera>
      <XrayLayer
        frame={{
          basket:
            buyer === undefined
              ? null
              : posed("basket", basketAt(seconds), buyer.left + buyer.width / 2, 0),
          camera: cameraAt(SHOTS, seconds),
          objects: xrayObjects(seconds, boxes),
          sweep: sweepAt(seconds),
          yes,
        }}
      />
      <Camera drift={0} shots={SHOTS}>
        <Scanner yes={yes} />
        <Message seconds={seconds} />
        <Cursor size={130} stops={STOPS} />
      </Camera>
    </Backdrop>
  );
}

const video: DemoVideo = {
  component: XrayBelt,
  durationInSeconds: DURATION,
  fps: 60,
  id: ID,
  motionBlur: BLUR,
  posterAt: 0,
  textures: {
    inside: { component: KraftInsideSheet, ...KRAFT_SHEET },
    kraft: { component: KraftSheet, ...KRAFT_SHEET },
  },
};

export default video;
