import { zoom, type Format } from "./format";
import { swell } from "./path";
import { at, clicked, TAKE } from "./timeline";

export const phone: Format = {
  card: { form: 184, formWidth: 366, left: -183, line: 76, radius: 18, width: 640 },
  carry: {
    from: { x: 0 },
    legs: [
      { at: 5.8, easing: swell, take: 2.8, to: { x: 150 } },
      { at: at.truck, take: TAKE.truck, to: { x: 705 } },
      { at: at.home, easing: swell, take: TAKE.home, to: { x: 0 } },
    ],
  },
  frame: { height: 1350, width: 1080 },
  head: {
    form: "p-4.5",
    heading: "text-heading-28",
    intro: "mb-7",
    logo: { left: -183, top: -218 },
  },
  panel: {
    entry: 420,
    message: 233,
    radius: 18,
    spare: 44,
    why: 94,
    width: 356,
    x: -178,
    y: 230,
  },
  pointer: 88,
  post: { height: 224, radius: 18, width: 322 },
  postPath: {
    from: { scale: 1, x: -161, y: 96 },
    legs: [
      { at: at.truck, take: 1.05, to: { scale: 0.8, x: -178, y: -31 } },
      { at: at.push, take: TAKE.push, to: { scale: 0.72, x: -190, y: -170 } },
    ],
  },
  ridges: {
    farPlace: { scale: 1.2, swell: 0.12, travel: 0.24, x: 1400, y: 800 },
    middlePlace: { scale: 1.45, swell: 0.24, travel: 0.52, x: 1845, y: 735 },
    nearPlace: { scale: 1.75, swell: 0.42, travel: 1.05, x: 2010, y: 698 },
  },
  rise: 300,
  row: { height: 105, pad: 16, side: 20, top: 12 },
  shots: {
    from: { depth: zoom(2.5), x: 0, y: 0 },
    legs: [
      { at: 0.2, take: 1.6, to: { depth: zoom(2.72), y: 4 } },
      // First the card takes the place of the heading, then the rows only grow down.
      { at: clicked.analyze, take: 1.1, to: { depth: zoom(2.82), y: 150 } },
      { at: 3.3, easing: swell, take: 1.5, to: { y: 196 } },
      { at: at.open - 0.1, take: 1.25, to: { depth: zoom(3), y: 222 } },
      { at: 6.2, easing: swell, take: 2.4, to: { depth: zoom(3.12) } },
      // The page lays its pause button over the lower right corner, so the panel ends above it.
      { at: at.truck, take: TAKE.truck, to: { depth: zoom(2.5), y: 219.5 } },
      { at: 9.6, easing: swell, take: 1.6, to: { depth: zoom(2.53) } },
      { at: at.push, take: TAKE.push, to: { depth: zoom(2.86), y: 356 } },
      { at: 12.2, easing: swell, take: 2.8, to: { depth: zoom(2.91) } },
      { at: at.home, easing: swell, take: TAKE.home, to: { depth: zoom(2.5), y: 0 } },
    ],
  },
  skyline: 905,
  stops: [
    { at: 0, x: 120, y: 226 },
    { at: at.field, bow: 0.08, press: true, travel: 0.5, x: -20, y: 86 },
    { at: at.analyze, bow: 0.08, press: true, travel: 0.6, x: 118, y: 86 },
    { at: 3.7, bow: 0.05, travel: 1.1, x: 158, y: 262 },
    { at: at.pick, bow: 0.08, press: true, travel: 0.7, x: 158, y: 132 },
    { at: 6.3, bow: 0.05, travel: 1.2, x: 120, y: 352 },
    { at: 9.6, bow: 0.05, travel: 1.2, x: -30, y: 432 },
    { at: at.copy, bow: 0.08, press: true, travel: 0.9, x: -100, y: 386 },
    { at: at.sent, bow: 0.06, press: true, travel: 0.9, x: 96, y: 430 },
    { at: 14.7, bow: 0.04, travel: 0.6, x: 88, y: 446 },
    { at: at.home + TAKE.home, bow: 0, travel: TAKE.home, x: 120, y: 226 },
  ],
  sun: { horizon: 775, noon: -385 },
};
