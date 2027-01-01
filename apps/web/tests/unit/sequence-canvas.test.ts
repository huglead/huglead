import { describe, expect, it } from "vitest";
import {
  canvasPlane,
  firstView,
  roomBesidePanel,
  viewOn,
  viewWith,
} from "../../src/lib/sequence-canvas";

const SIZE = { height: 800, width: 1000 };

describe("canvasPlane", () => {
  it("has room around the steps, so that every card can be moved to anywhere", () => {
    expect(canvasPlane(SIZE, { height: 1000, left: -300, right: 200 })).toEqual({
      axis: 900,
      height: 1880,
      top: 400,
      width: 1700,
    });
  });

  it("lets a short sequence stand at the top too", () => {
    const { height, top } = canvasPlane(SIZE, { height: 100, left: -124, right: 124 });

    expect(height - top).toBe(SIZE.height);
  });
});

describe("firstView", () => {
  it("has New lead in the middle of the top", () => {
    expect(firstView(SIZE)).toEqual({ left: -500, top: -28 });
  });
});

describe("the room beside the panel", () => {
  it("is what the panel leaves free at the side, or above a sheet", () => {
    expect(roomBesidePanel(SIZE, false)).toEqual({ height: 800, width: 600 });
    expect(roomBesidePanel({ height: 800, width: 700 }, false)).toEqual({
      height: 800,
      width: 350,
    });
    expect(roomBesidePanel(SIZE, true)).toEqual({ height: 304, width: 1000 });
  });
});

describe("viewWith", () => {
  const view = { left: -500, top: 200 };
  const card = { height: 76, x: 0, y: 400 };

  it("stays where it is while the whole card is in view", () => {
    expect(viewWith(card, view, SIZE)).toEqual(view);
  });

  it("goes only as far as needed to show a card with some room around it", () => {
    expect(viewWith({ ...card, y: 100 }, view, SIZE).top).toBe(64);
    expect(viewWith({ ...card, y: 2000 }, view, SIZE).top).toBe(1312);
    expect(viewWith({ ...card, x: -600 }, view, SIZE).left).toBe(-752);
    expect(viewWith({ ...card, x: 600 }, view, SIZE).left).toBe(-248);
  });

  it("shows the count beside the card too", () => {
    const counted = { ...card, sideRoom: 64, x: 600 };

    expect(viewWith(counted, view, SIZE).left).toBe(-184);
    expect(viewOn(counted, SIZE).left).toBe(132);
  });

  it("never goes above New lead", () => {
    expect(viewWith({ ...card, y: 0 }, view, SIZE).top).toBe(-28);
  });

  it("has the card in the middle when there is no room to spare", () => {
    expect(viewWith(card, view, { height: 100, width: 250 })).toEqual({ left: -125, top: 388 });
  });
});

describe("viewOn", () => {
  it("has the card in the middle, and nothing above New lead", () => {
    const card = { height: 80, x: -100, y: 900 };

    expect(viewOn(card, SIZE)).toEqual({ left: -600, top: 540 });
    expect(viewOn({ ...card, y: 100 }, SIZE).top).toBe(-28);
  });
});
