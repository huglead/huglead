import { zoom, type Format } from "./format";
import { swell } from "./path";
import { at, clicked, TAKE } from "./timeline";

export const phone: Format = {
  card: { form: 184, formWidth: 366, line: 76, radius: 18, width: 366 },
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
  isPhone: true,
  panel: {
    entry: 420,
    message: 197,
    radius: 18,
    signals: 280,
    spare: 44,
    top: 231,
    width: 368,
    x: -184,
    y: 230,
  },
  pointer: 88,
  post: { height: 224, radius: 18, width: 322 },
  postPath: {
    from: { scale: 1, x: -161, y: 96 },
    legs: [{ at: at.truck, take: 1.5, to: { x: -640 } }],
  },
  ridges: {
    farPlace: { scale: 1.2, swell: 0.12, travel: 0.24, x: 1400, y: 800 },
    middlePlace: { scale: 1.45, swell: 0.24, travel: 0.52, x: 1845, y: 735 },
    nearPlace: { scale: 1.75, swell: 0.42, travel: 1.05, x: 2010, y: 698 },
  },
  rise: 300,
  row: { face: { x: 16, y: 15.5 }, height: 184, top: 4 },
  shots: {
    from: { depth: zoom(2.5), x: 0, y: 0 },
    legs: [
      { at: 0.2, take: 1.6, to: { depth: zoom(2.72), y: 4 } },
      { at: clicked.analyze, take: 1.1, to: { depth: zoom(2.68), y: 130 } },
      { at: 3, easing: swell, take: 1.8, to: { depth: zoom(2.72), y: 176 } },
      { at: at.open - 0.1, take: 1.25, to: { depth: zoom(3), y: 222 } },
      { at: 6.2, easing: swell, take: 2.4, to: { depth: zoom(3.12) } },
      { at: at.truck, take: TAKE.truck, to: { depth: zoom(2.62), y: 250 } },
      { at: 9.4, easing: swell, take: 1.9, to: { depth: zoom(2.63) } },
      { at: at.push, take: TAKE.push, to: { depth: zoom(2.76), y: 338 } },
      { at: 12.2, easing: swell, take: 2.8, to: { depth: zoom(2.81) } },
      { at: at.home, easing: swell, take: TAKE.home, to: { depth: zoom(2.5), y: 0 } },
    ],
  },
  skyline: 905,
  stops: [
    { at: 0, x: 120, y: 226 },
    { at: at.field, bow: 0.08, press: true, travel: 0.5, x: -20, y: 86 },
    { at: at.analyze, bow: 0.08, press: true, travel: 0.6, x: 118, y: 86 },
    { at: 3.7, bow: 0.05, travel: 1.1, x: 148, y: 300 },
    { at: at.pick, bow: 0.08, press: true, travel: 0.7, x: 96, y: 222 },
    { at: 6.3, bow: 0.05, travel: 1.2, x: 120, y: 352 },
    { at: 9.6, bow: 0.05, travel: 1.2, x: -30, y: 396 },
    { at: at.copy, bow: 0.08, press: true, travel: 0.9, x: -100, y: 350 },
    { at: at.sent, bow: 0.06, press: true, travel: 0.9, x: 96, y: 394 },
    { at: 14.7, bow: 0.04, travel: 0.6, x: 88, y: 410 },
    { at: at.home + TAKE.home, bow: 0, travel: TAKE.home, x: 120, y: 226 },
  ],
  sun: { horizon: 775, noon: -385 },
};
