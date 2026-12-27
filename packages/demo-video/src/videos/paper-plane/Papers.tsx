import { useLayoutEffect, useMemo } from "react";
import {
  DoubleSide,
  Matrix4,
  MeshLambertMaterial,
  Vector2,
  Vector3,
  Vector4,
  type Texture,
} from "three";
import { ease, lerp, progress } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { useSeconds } from "../../kit/useSeconds";
import { LINES } from "./faces";
import { cutSheet, shapeSheet } from "./paper";
import { cutPlaneSheet, foldPoint, foldStateAt, SHEET } from "./plane";
import { CELL, COLUMNS, landing, POST, ROWS, slipMotion, slips } from "./slips";
import { palette, patchForSun, type SunUniforms } from "./sunlight";
import { arrivals, letter, pen, postOut } from "./timeline";

const ID = "paper-plane";

interface PaperProps {
  sun: SunUniforms;
}

export function Slips({ sun }: Readonly<PaperProps>) {
  const seconds = useSeconds();
  const map = useCardTexture(ID, "slips");
  const cuts = useCardTexture(ID, "slipCuts");
  const sheets = useMemo(
    () =>
      slips.map((slip) => {
        const sheet = cutSheet({ cell: 34, height: slip.height, width: slip.width });
        const uv = sheet.geometry.getAttribute("uv");
        const column = slip.index % COLUMNS;
        const row = Math.floor(slip.index / COLUMNS);

        for (let index = 0; index < uv.count; index += 1) {
          uv.setXY(
            index,
            (column + 0.5 + ((uv.getX(index) - 0.5) * slip.width) / CELL.width) / COLUMNS,
            1 - (row + 0.5 - ((uv.getY(index) - 0.5) * slip.height) / CELL.height) / ROWS,
          );
        }

        return { sheet, slip };
      }),
    [],
  );
  const material = useMemo(() => {
    const paper = new MeshLambertMaterial({
      alphaMap: cuts,
      alphaTest: 0.5,
      alphaToCoverage: true,
      color: "#eeeae4",
      map,
      side: DoubleSide,
    });
    patchForSun(paper, sun, { bump: 0.13, glow: 0.42, grainScale: new Vector2(9, 6) });
    return paper;
  }, [cuts, map, sun]);

  const motions = sheets.map(({ sheet, slip }) => ({
    motion: slipMotion(slip, seconds),
    sheet,
    slip,
  }));

  useLayoutEffect(() => {
    for (const { motion, sheet } of motions) {
      if (!motion.isGone) {
        shapeSheet(sheet, motion.place, motion.rest);
      }
    }
  });

  return motions.map(({ motion, sheet, slip }) => (
    <mesh
      castShadow
      frustumCulled={false}
      geometry={sheet.geometry}
      key={slip.index}
      material={material}
      receiveShadow
      visible={!motion.isGone}
    />
  ));
}

const MARK_AND_WORDS = `
uniform sampler2D uMark;
uniform sampler2D uWords;
uniform vec3 uBack;
`;

const POST_COLOR = `
float marked = texture2D(uMark, vUv).a * (1.0 - smoothstep(uReveal - 0.004, uReveal + 0.002, vUv.x));
diffuseColor.rgb *= mix(vec3(1.0), vec3(1.0, 0.74, 0.05), marked);
if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.98, 0.96, 0.92);
`;

const LETTER_COLOR = `
float row = floor(((1.0 - vUv.y) * ${SHEET.height.toFixed(1)} - ${(LINES.first - LINES.pitch / 2).toFixed(1)}) / ${LINES.pitch.toFixed(1)});
float reach = row < 1.0 ? uWritten.x : row < 2.0 ? uWritten.y : row < 3.0 ? uWritten.z : uWritten.w;
float printed = 1.0 - smoothstep(reach - 0.012, reach + 0.004, vUv.x);
vec4 mark = texture2D(uMark, vUv);
vec4 word = texture2D(uWords, vUv);
if (gl_FrontFacing) {
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.74, 0.05), mark.a * printed);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.006, 0.013, 0.045), word.a * printed);
} else {
  diffuseColor.rgb = uBack;
}
`;

export function Post({ sun }: Readonly<PaperProps>) {
  const seconds = useSeconds();
  const map = useCardTexture(ID, "post");
  const mark = useCardTexture(ID, "postMark");
  const sheet = useMemo(() => cutSheet({ cell: 38, height: POST.height, width: POST.width }), []);
  const bounds = useMemo(() => inkBounds(mark), [mark]);
  const reveal = useMemo(() => ({ value: 0 }), []);
  const material = useMemo(() => {
    const paper = new MeshLambertMaterial({ map, side: DoubleSide });
    patchForSun(paper, sun, {
      bump: 0.15,
      color: POST_COLOR,
      declare: `${MARK_AND_WORDS}uniform float uReveal;`,
      glow: 0.42,
      grainScale: new Vector2(3, 1.6),
      uniforms: { uMark: { value: mark }, uReveal: reveal },
    });
    return paper;
  }, [map, mark, reveal, sun]);
  const isHere = seconds < postOut.at + postOut.duration || seconds >= arrivals.last;

  useLayoutEffect(() => {
    const swiped = progress(seconds, {
      at: pen.swipe,
      duration: pen.swipeTime,
      easing: ease.travel,
    });
    const isNext = seconds >= arrivals.last;
    reveal.value = isNext
      ? -1
      : bounds.left + (bounds.right - bounds.left) * swiped - 0.02 * (1 - swiped);
    const rest = isNext
      ? POST.z
      : lerp(POST.z, 3, progress(seconds, { at: pen.land - 0.2, duration: 0.25 }));
    const gone = progress(seconds, { ...postOut, easing: ease.camera });
    const flat = isNext ? 1 : 1 - progress(seconds, { at: letter.at - 0.3, duration: 0.5 });
    const rested = (point: Vector3) => {
      const low = Math.max(0, -point.x / POST.width - point.y / POST.height - 0.45);
      const high = Math.max(0, point.x / POST.width + point.y / POST.height - 0.6);
      point.z += flat * (46 * low * low + 90 * high * high);
    };

    shapeSheet(
      sheet,
      isNext
        ? landing({
            age: seconds - arrivals.last,
            band: 260,
            duration: arrivals.lastDuration,
            key: "post",
            rested,
            size: POST.width / 2,
            x: POST.x,
            y: POST.y,
            z: rest,
          })
        : (point) => {
            rested(point);
            point.x += POST.x - 1750 * gone;
            point.y += POST.y;
            point.z += rest;
          },
      2,
    );
  }, [bounds, reveal, seconds, sheet]);

  return (
    <mesh
      castShadow
      frustumCulled={false}
      geometry={sheet.geometry}
      material={material}
      receiveShadow
      visible={isHere}
    />
  );
}

interface InkBounds {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

const PROBE = { height: 212, width: 300 };
const WHOLE = { from: 0, to: 1 };

export function inkBounds({ image }: Texture, band = WHOLE): InkBounds {
  const canvas = document.createElement("canvas");
  canvas.width = PROBE.width;
  canvas.height = PROBE.height;
  const context = canvas.getContext("2d");

  if (context === null || !(image instanceof HTMLImageElement)) {
    throw new Error("The ink texture is not an image that a canvas can read.");
  }

  context.drawImage(image, 0, 0, PROBE.width, PROBE.height);
  const { data } = context.getImageData(0, 0, PROBE.width, PROBE.height);
  const inked = Array.from({ length: PROBE.width * PROBE.height }, (_, index) => index).filter(
    (index) => {
      const row = Math.floor(index / PROBE.width) / PROBE.height;
      return row >= band.from && row < band.to && (data[index * 4 + 3] ?? 0) > 100;
    },
  );
  const columns = inked.map((index) => index % PROBE.width);
  const rows = inked.map((index) => Math.floor(index / PROBE.width));

  return {
    bottom: 1 - (Math.max(...rows) + 1) / PROBE.height,
    left: Math.min(...columns) / PROBE.width,
    right: (Math.max(...columns) + 1) / PROBE.width,
    top: 1 - Math.min(...rows) / PROBE.height,
  };
}

interface LetterProps extends PaperProps {
  matrix: Matrix4;
  visible: boolean;
  warp: (point: Vector3) => void;
  written: readonly number[];
}

export function Letter({ matrix, sun, visible, warp, written }: Readonly<LetterProps>) {
  const seconds = useSeconds();
  const words = useCardTexture(ID, "letter");
  const mark = useCardTexture(ID, "letterMark");
  const sheet = useMemo(cutPlaneSheet, []);
  const reveal = useMemo(() => ({ value: new Vector4(-1, -1, -1, -1) }), []);
  const material = useMemo(() => {
    const paper = new MeshLambertMaterial({ color: palette.sheet, side: DoubleSide });
    patchForSun(paper, sun, {
      bump: 0.15,
      color: LETTER_COLOR,
      declare: `${MARK_AND_WORDS}uniform vec4 uWritten;`,
      glow: 0.25,
      grainScale: new Vector2(3, 2.1),
      uniforms: {
        uBack: { value: palette.accent },
        uMark: { value: mark },
        uWords: { value: words },
        uWritten: reveal,
      },
    });
    return paper;
  }, [mark, reveal, sun, words]);

  useLayoutEffect(() => {
    const state = foldStateAt(seconds);
    reveal.value.fromArray([...written]);
    shapeSheet(sheet, (point) => {
      foldPoint(point, state);
      warp(point);
    });
  }, [reveal, seconds, sheet, warp, written]);

  return (
    <mesh
      castShadow
      frustumCulled={false}
      geometry={sheet.geometry}
      material={material}
      matrix={matrix}
      matrixAutoUpdate={false}
      receiveShadow
      visible={visible}
    />
  );
}
