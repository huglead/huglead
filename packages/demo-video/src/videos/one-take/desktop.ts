import { zoom, type Format } from "./format";
import { swell } from "./path";
import { at, TAKE } from "./timeline";

export const desktop: Format = {
  card: { form: 204, formWidth: 640, left: -320, line: 76, radius: 18, width: 640 },
  carry: {
    from: { x: 0 },
    legs: [
      { at: 5.8, easing: swell, take: 2.8, to: { x: 150 } },
      { at: at.truck, take: TAKE.truck, to: { x: 705 } },
      { at: at.home, easing: swell, take: TAKE.home, to: { x: 0 } },
    ],
  },
  frame: { height: 1080, width: 1920 },
  head: {
    form: "p-7",
    heading: "text-heading-36 tracking-display",
    intro: "mb-8",
    // Where the app puts its logo when its window is 1036 px wide and 700 px high.
    logo: { left: -486, top: -250 },
  },
  panel: {
    entry: 420,
    message: 189,
    radius: 18,
    spare: 0,
    why: 94,
    width: 424,
    x: -264,
    y: 144,
  },
  pointer: 84,
  post: { height: 224, radius: 18, width: 322 },
  postPath: {
    from: { scale: 1, x: -300, y: 96 },
    legs: [
      { at: at.truck, take: TAKE.truck, to: { scale: 0.62, x: -456, y: 88 } },
      { at: at.push, take: TAKE.push, to: { scale: 0.56, x: -560, y: 88 } },
    ],
  },
  ridges: {
    farPlace: { scale: 1.3, swell: 0.12, travel: 0.24, x: 1400, y: 800 },
    middlePlace: { scale: 1.62, swell: 0.24, travel: 0.52, x: 1845, y: 735 },
    nearPlace: { scale: 1.95, swell: 0.42, travel: 1.05, x: 2010, y: 698 },
  },
  rise: 470,
  row: { height: 105, pad: 16, side: 28, top: 12 },
  shots: {
    from: { depth: zoom(1.85), x: 0, y: 8 },
    legs: [
      { at: 0.2, take: 1.6, to: { depth: zoom(2.75), y: 62 } },
      { at: 2.4, take: 1.7, to: { depth: zoom(3.35), x: -112, y: 120 } },
      { at: 3.6, easing: swell, take: 1.6, to: { depth: zoom(3.5), y: 150 } },
      { at: at.open - 0.1, take: 1.25, to: { depth: zoom(3.2), x: -139, y: 235 } },
      { at: 6.2, easing: swell, take: 2.4, to: { depth: zoom(3.42) } },
      { at: at.truck, take: TAKE.truck, to: { depth: zoom(2.94), x: -148, y: 203 } },
      { at: 9.6, easing: swell, take: 1.6, to: { depth: zoom(2.98) } },
      { at: at.push, take: TAKE.push, to: { depth: zoom(4.2), x: -52, y: 251 } },
      { at: 12.2, easing: swell, take: 2.8, to: { depth: zoom(4.28) } },
      { at: at.home, easing: swell, take: TAKE.home, to: { depth: zoom(1.85), x: 0, y: 8 } },
    ],
  },
  skyline: 770,
  stops: [
    { at: 0, x: 262, y: 236 },
    { at: at.field, bow: 0.08, press: true, travel: 0.5, x: -60, y: 92 },
    { at: at.analyze, bow: 0.08, press: true, travel: 0.6, x: 262, y: 98 },
    { at: 3.7, bow: 0.05, travel: 1.1, x: 92, y: 244 },
    { at: at.pick, bow: 0.08, press: true, travel: 0.7, x: 54, y: 190 },
    { at: 6.3, bow: 0.05, travel: 1.2, x: 42, y: 318 },
    { at: 9.6, bow: 0.05, travel: 1.2, x: 26, y: 350 },
    { at: at.copy, bow: 0.08, press: true, travel: 0.9, x: -186, y: 300 },
    { at: at.sent, bow: 0.06, press: true, travel: 0.9, x: 68, y: 298 },
    { at: 14.7, bow: 0.04, travel: 0.6, x: 122, y: 342 },
    { at: at.home + TAKE.home, bow: 0, travel: TAKE.home, x: 262, y: 236 },
  ],
  sun: { horizon: 640, noon: -520 },
};
