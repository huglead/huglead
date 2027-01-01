import { zoom, type Format } from "./format";
import { swell } from "./path";
import { at, clicked, TAKE } from "./timeline";

export const desktop: Format = {
  card: { form: 204, formWidth: 640, line: 76, radius: 18, width: 880 },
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
    logo: { left: -486, top: -250 },
  },
  isPhone: false,
  panel: {
    entry: 700,
    message: 153,
    radius: 18,
    signals: 280,
    spare: 0,
    top: 206,
    width: 504,
    x: -233,
    y: 144,
  },
  pointer: 84,
  post: { height: 224, radius: 18, width: 322 },
  postPath: {
    from: { scale: 1, x: -300, y: 96 },
    legs: [
      { at: at.truck, take: TAKE.truck, to: { scale: 0.95, x: -567, y: 46 } },
      { at: at.push, take: TAKE.push, to: { scale: 0.85, x: -700, y: 46 } },
    ],
  },
  ridges: {
    farPlace: { scale: 1.3, swell: 0.12, travel: 0.24, x: 1400, y: 800 },
    middlePlace: { scale: 1.62, swell: 0.24, travel: 0.52, x: 1845, y: 735 },
    nearPlace: { scale: 1.95, swell: 0.42, travel: 1.05, x: 2010, y: 698 },
  },
  rise: 470,
  row: { face: { x: 20, y: 14 }, height: 65, top: 8 },
  shots: {
    from: { depth: zoom(1.85), x: 0, y: 8 },
    legs: [
      { at: 0.2, take: 1.6, to: { depth: zoom(2.75), y: 62 } },
      { at: clicked.analyze, take: TAKE.search, to: { depth: zoom(2), y: 100 } },
      { at: 3, easing: swell, take: 1.9, to: { depth: zoom(2.06), y: 150 } },
      { at: at.open - 0.1, take: 1.25, to: { depth: zoom(3.2), x: -139, y: 235 } },
      { at: 6.2, easing: swell, take: 2.4, to: { depth: zoom(3.42) } },
      { at: at.truck - 0.1, take: 1.3, to: { y: 177 } },
      { at: at.truck, take: TAKE.truck, to: { depth: zoom(1.98), x: -148 } },
      { at: 9.4, easing: swell, take: 1.9, to: { depth: zoom(2.01) } },
      { at: at.push, take: TAKE.push, to: { depth: zoom(3.42), x: 19, y: 233 } },
      { at: 12.2, easing: swell, take: 2.8, to: { depth: zoom(3.49) } },
      { at: at.home, easing: swell, take: TAKE.home, to: { depth: zoom(1.85), x: 0, y: 8 } },
    ],
  },
  skyline: 770,
  stops: [
    { at: 0, x: 262, y: 236 },
    { at: at.field, bow: 0.08, press: true, travel: 0.5, x: -60, y: 92 },
    { at: at.analyze, bow: 0.08, press: true, travel: 0.6, x: 262, y: 98 },
    { at: 3.7, bow: 0.05, travel: 1.1, x: -140, y: 262 },
    { at: at.pick, bow: 0.08, press: true, travel: 0.7, x: -131, y: 90 },
    { at: 6.3, bow: 0.05, travel: 1.2, x: 42, y: 318 },
    { at: 9.6, bow: 0.05, travel: 1.2, x: 26, y: 314 },
    { at: at.copy, bow: 0.08, press: true, travel: 0.9, x: -140, y: 265 },
    { at: at.sent, bow: 0.06, press: true, travel: 0.9, x: 196, y: 264 },
    { at: 14.7, bow: 0.04, travel: 0.6, x: 214, y: 308 },
    { at: at.home + TAKE.home, bow: 0, travel: TAKE.home, x: 262, y: 236 },
  ],
  sun: { horizon: 640, noon: -520 },
};
