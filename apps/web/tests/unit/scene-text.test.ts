import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TextBacking, type TextBox } from "../../src/components/living-range/backing";
import {
  lightOnStills,
  lookOf,
  type SceneText,
  type SceneWay,
} from "../../src/components/living-range/crossing";
import { frameFor, textHeightsFor } from "../../src/components/living-range/frame";
import { SceneMotion } from "../../src/components/living-range/motion";
import {
  inksFor,
  inksOn,
  sceneFor,
  sceneSteps,
  stillFor,
  type InkZone,
  type SceneInk,
  type SceneStep,
  type SceneTheme,
  type StillName,
} from "../../src/components/living-range/steps";

interface Change {
  from: SceneStep;
  theme: SceneTheme;
  to: SceneStep;
}

interface Visit {
  seconds: number;
  step: SceneStep;
  theme: SceneTheme;
}

const FRAME = 1 / 60;
const ZONES = ["ground", "sky", "top"] as const satisfies readonly InkZone[];
const THEMES = ["dark", "light"] as const;
const FLOW: readonly SceneStep[] = sceneSteps.filter((step) => step !== "error");

const changes: Change[] = THEMES.flatMap((theme) =>
  FLOW.slice(1).flatMap((to, i) => {
    const from = FLOW[i] ?? to;

    return [
      { from, theme, to },
      { from: to, theme, to: from },
    ];
  }),
);

function textAt(way: SceneWay): SceneText {
  return {
    ground: lookOf("ground", way.ground),
    sky: lookOf("sky", way.sky),
    top: lookOf("top", way.top),
  };
}

const HEIGHTS = [
  { height: 844, width: 390 },
  { height: 1024, width: 768 },
  { height: 768, width: 1024 },
  { height: 900, width: 1440 },
  { height: 1080, width: 2560 },
].flatMap((size) => [0, 130].map((scrolled) => textHeightsFor(size, scrolled)));

function textsIn(motion: SceneMotion): SceneText[] {
  return HEIGHTS.map((heights) => textAt(motion.wayAt(heights)));
}

function opened(step: SceneStep, theme: SceneTheme): SceneMotion {
  return new SceneMotion({ intro: false, step, theme });
}

function wait(motion: SceneMotion, seconds: number): void {
  for (let i = 0; i < seconds / FRAME; i++) {
    motion.advance(FRAME);
  }
}

function inkChanges(looks: readonly SceneText[], zone: InkZone): SceneInk[] {
  return looks
    .map((look) => look[zone].ink)
    .filter((ink, i, inks) => i === 0 || ink !== inks[i - 1]);
}

function unhelped(step: SceneStep, theme: SceneTheme): SceneText {
  const { ground, sky, top } = inksFor(step, theme);

  return {
    ground: { halo: 0, ink: ground },
    sky: { halo: 0, ink: sky },
    top: { halo: 0, ink: top },
  };
}

describe("text on the live scene", () => {
  it("needs no halo on any settled step, in the ink of that step", () => {
    for (const theme of THEMES) {
      for (const step of sceneSteps) {
        const motion = opened(step, theme);

        const plain = HEIGHTS.map(() => unhelped(step, theme));

        expect(textsIn(motion), step).toEqual(plain);
        wait(motion, 60);
        expect(textsIn(motion), step).toEqual(plain);
      }
    }
  });

  it("changes its ink once on the way to another ink, under a halo", () => {
    for (const { from, theme, to } of changes) {
      const motion = opened(from, theme);
      const frames = [textsIn(motion)];

      motion.goTo(to);

      for (let i = 0; i < 6 / FRAME; i++) {
        motion.advance(FRAME);
        frames.push(textsIn(motion));
      }

      for (const [i] of HEIGHTS.entries()) {
        const looks = frames.flatMap((texts) => texts[i] ?? []);

        for (const zone of ZONES) {
          const inks = [from, to].map((step) => inksFor(step, theme)[zone]);
          const strongest = Math.max(...looks.map((look) => look[zone].halo));

          expect(inkChanges(looks, zone), `${from} to ${to}`).toEqual([...new Set(inks)]);
          expect(strongest > 0.1, `${from} to ${to}`).toBe(inks[0] !== inks[1]);
        }
      }
    }
  });

  it("turns dark later behind words that a scroll has taken higher in the sky", () => {
    const size = { height: 768, width: 1024 };
    const motion = opened("exclusions", "light");
    const darkFrames = [0, 0];

    motion.goTo("signals");

    for (let i = 0; i < 6 / FRAME; i++) {
      motion.advance(FRAME);

      for (const [n, scrolled] of [0, 130].entries()) {
        const { ink } = textAt(motion.wayAt(textHeightsFor(size, scrolled))).sky;

        darkFrames[n] = (darkFrames[n] ?? 0) + (ink === "dark" ? 1 : 0);
      }
    }

    const [atTop = 0, scrolledDown = 0] = darkFrames;

    expect(scrolledDown).toBeGreaterThan(0);
    expect(atTop).toBeGreaterThan(scrolledDown);
  });

  it("settles within 4 s, or 6 s where the sky changes its ink, and never overshoots", () => {
    for (const { from, theme, to } of changes) {
      const motion = opened(from, theme);
      const start = motion.frame().sun;
      const isForward = FLOW.indexOf(to) > FLOW.indexOf(from);
      const end = Math.max(sceneFor(to)[theme].sun, isForward ? start : 0);
      const [creep] = sceneFor(to).creep;
      const crosses = inksFor(from, theme).sky !== inksFor(to, theme).sky;
      const suns: number[] = [];

      motion.goTo(to);

      for (let i = 0; i < (crosses ? 6 : 4) / FRAME; i++) {
        motion.advance(FRAME);
        suns.push(motion.frame().sun);
      }

      const last = suns.at(-1) ?? start;
      const left = Math.max(end - last, last - end - creep);
      const change = `${from} to ${to}`;

      expect(left, change).toBeLessThanOrEqual(0.05 * Math.abs(end - start));
      expect(Math.min(...suns), change).toBeGreaterThan(Math.min(start, end) - 1e-4);
      expect(Math.max(...suns), change).toBeLessThan(Math.max(start, end + creep) + 1e-4);
    }
  });

  it("never comes to rest where text needs a halo, whatever way someone takes in either theme", () => {
    const visit = fc.record({
      seconds: fc.double({ max: 6, min: 0, noNaN: true }),
      step: fc.constantFrom(...sceneSteps),
      theme: fc.constantFrom(...THEMES),
    });
    const creepsThroughTheGroundCrossing: [SceneTheme, SceneStep, Visit[]] = [
      "light",
      "accounts",
      [
        { seconds: 0, step: "login", theme: "light" },
        { seconds: 0, step: "auth", theme: "light" },
      ],
    ];
    const creepsAheadInTheDark: [SceneTheme, SceneStep, Visit[]] = [
      "dark",
      "customer",
      [
        { seconds: 60, step: "customer", theme: "dark" },
        { seconds: 60, step: "titles", theme: "dark" },
        { seconds: 60, step: "companies", theme: "light" },
      ],
    ];
    const examples = [creepsThroughTheGroundCrossing, creepsAheadInTheDark];

    fc.assert(
      fc.property(
        fc.constantFrom(...THEMES),
        fc.constantFrom(...sceneSteps),
        fc.array(visit, { maxLength: 6, minLength: 1 }),
        (theme, first, visits) => {
          const motion = opened(first, theme);

          for (const { seconds, step, theme: next } of visits) {
            motion.goTo(step);
            wait(motion, seconds);
            motion.changeTheme(next);
          }

          wait(motion, 40);
          expect(textsIn(motion).flatMap((text) => ZONES.map((zone) => text[zone].halo))).toEqual(
            HEIGHTS.flatMap(() => [0, 0, 0]),
          );
        },
      ),
      { examples, numRuns: 60 + examples.length },
    );
  });
});

describe("the high clouds", () => {
  it("stay near where they are in the settled picture, however long it is open, and never jump", () => {
    const calm = opened("goals", "light");
    const clouds = () => {
      const { cirrus, cirrusTurn, warp } = calm.frame().clocks;

      return { cirrus, cirrusTurn, warp };
    };
    wait(calm, 20);
    const early = clouds();
    expect(early.cirrusTurn).toBe(early.warp);

    const path = Array.from({ length: 2000 }, () => {
      calm.advance(1);

      return clouds();
    });
    const turns = path.map(({ cirrusTurn }) => cirrusTurn);
    const drifts = path.map(({ cirrus }) => cirrus);
    const jumps = drifts.slice(1).map((drift, i) => Math.abs(drift - (drifts[i] ?? drift)));
    const perSecond = early.cirrus / 29;

    expect(Math.max(...turns)).toBeLessThanOrEqual(0.05 * 64);
    expect(Math.max(...drifts)).toBeLessThanOrEqual(perSecond * 64);
    expect(Math.min(...drifts)).toBeGreaterThan(0);
    expect(Math.max(...jumps)).toBeLessThanOrEqual(perSecond * 1.001);
  });
});

describe("text on the stills", () => {
  const names = fc.constantFrom<StillName>("dawn", "gold", "morning", "night", "sunrise");
  const picture = fc.record({ name: names, theme: fc.constantFrom(...THEMES) });

  it("changes its ink once in a fade, under a halo, and needs none before and after", () => {
    fc.assert(
      fc.property(picture, picture, fc.constantFrom(...HEIGHTS), (below, above, heights) => {
        const looks = Array.from({ length: 101 }, (_, i) =>
          textAt(
            lightOnStills(
              [
                { amount: 1, isBare: false, picture: below },
                { amount: i / 100, isBare: false, picture: above },
              ],
              { below: "ground", heights },
            ).way,
          ),
        );

        for (const zone of ZONES) {
          const inks = [below, above].map((each) => inksOn(each)[zone]);

          expect(inkChanges(looks, zone)).toEqual([...new Set(inks)]);
          expect(looks.at(0)?.[zone].halo).toBe(0);
          expect(looks.at(-1)?.[zone].halo).toBe(0);
          expect(Math.max(...looks.map((look) => look[zone].halo)) > 0.1).toBe(inks[0] !== inks[1]);
        }
      }),
    );
  });

  it("has the ink of every step on its still, and help only until the still has arrived", () => {
    for (const theme of THEMES) {
      for (const step of sceneSteps) {
        const still = { name: stillFor(step, theme), theme };

        for (const heights of HEIGHTS) {
          const arrival = (amount: number) =>
            lightOnStills(
              [
                { amount: 1, isBare: true, picture: still },
                { amount, isBare: false, picture: still },
              ],
              { below: "ground", heights },
            );

          expect(textAt(arrival(1).way), step).toEqual(unhelped(step, theme));
          expect(arrival(1).help, step).toEqual({ ground: 0, sky: 0, top: 0 });
          expect(arrival(0.5).help.sky, step).toBeCloseTo(arrival(0).help.sky / 2);
          expect([0, 0.5, 1].map((amount) => arrival(amount).drawn)).toEqual([0, 0.5, 1]);
        }
      }
    }
  });
});

describe("the button below the card", () => {
  it("takes its ink from the bare colours, then from the rock or fog behind it", () => {
    const picture = { name: "gold", theme: "light" } as const;
    const [heights = { sky: 0, top: 0 }] = HEIGHTS;
    const inkOn = (isBare: boolean, below: InkZone) =>
      textAt(lightOnStills([{ amount: 1, isBare, picture }], { below, heights }).way).ground.ink;

    expect(inkOn(true, "sky")).toBe("dark");
    expect(inkOn(false, "sky")).toBe("light");
    expect(inkOn(false, "ground")).toBe("dark");
  });
});

describe("the backing of the Back button", () => {
  const size = { height: 900, width: 1440 };
  const night: SceneWay = { ground: 0, sky: 0, top: 0 };
  const back: TextBox = [680, 794, 80, 36];

  function shadeAfter(backing: TextBacking, box: TextBox | null, seconds: number): number {
    backing.follow(box, night, frameFor(size), size, seconds);

    return backing.frame(frameFor(size), size, "dark").shade[0][3];
  }

  it("is there in the first frame of a step, also where the button was before", () => {
    const backing = new TextBacking();
    const full = shadeAfter(backing, back, 10);
    expect(full).toBeGreaterThan(0.5);

    expect(shadeAfter(backing, null, 1)).toBeLessThan(0.01 * full);
    expect(shadeAfter(backing, back, FRAME)).toBeCloseTo(full);

    backing.expectJump();
    expect(shadeAfter(backing, [680, 700, 80, 36], FRAME)).toBeCloseTo(full);
  });

  it("changes in one frame where a scroll takes the button to ground of the other ink", () => {
    const backing = new TextBacking();
    const gold: SceneWay = { ground: 1, sky: 0, top: 0 };
    const amounts = (box: TextBox) => {
      backing.follow(box, gold, frameFor(size), size, FRAME);
      const { mist, shade } = backing.frame(frameFor(size), size, "light");

      return { mist: mist[0][3] + mist[1][3], shade: shade[0][3] + shade[1][3] };
    };

    expect(amounts(back)).toEqual({ mist: expect.closeTo(0.8), shade: 0 });
    expect(amounts([680, 300, 80, 36])).toEqual({ mist: 0, shade: expect.closeTo(1) });
  });
});
