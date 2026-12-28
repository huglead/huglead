import type { TextBox } from "./backing";
import type { SeenPicture } from "./crossing";
import { frameFor, stillRegions, stillShapeFor, type StillShape, type WindowSize } from "./frame";
import { progressOf } from "./maths";
import type { StillName, StillPicture } from "./steps";
import { washOf } from "./wash";

const FILL = { height: "100%", inset: "0", position: "absolute", width: "100%" };

const ARRIVAL_FADE_MS = 700;

/** The dark theme has no morning: its last steps keep the gold. */
export type StillFile =
  `dark-${Exclude<StillName, "morning">}-${StillShape}` | `light-${StillName}-${StillShape}`;

export function stillFileFor({ name, theme }: StillPicture, size: WindowSize): StillFile {
  const shape = stillShapeFor(size);

  return theme === "light"
    ? `light-${name}-${shape}`
    : `dark-${name === "morning" ? "gold" : name}-${shape}`;
}

/** A picture that fades in over the one below it. */
interface Cover {
  readonly animation: Animation;
  readonly seen: Omit<SeenPicture, "amount">;
}

interface StillBacking {
  /** The share of mist, for dark text. The rest is shadow, for white text. */
  readonly mist: number;
  readonly opacity: number;
}

interface StillLayerOptions {
  /** The picture changes, now or in a fade that starts now. */
  onChange: () => void;
  onError: (error: unknown) => void;
  urls: Readonly<Record<StillFile, string>>;
}

/** Finished pictures, placed exactly where the live scene draws the same thing. */
export class StillLayer {
  public readonly element = document.createElement("div");
  private readonly backing = document.createElement("div");
  private readonly base = document.createElement("div");
  private readonly covers = new Set<Cover>();
  /** The picture that is on its way. */
  private coming: StillPicture | null = null;
  /** Whether each file that was asked for is here. One that failed isn't asked for again. */
  private readonly files = new Map<StillFile, boolean>();
  private readonly onChange: () => void;
  private readonly onError: (error: unknown) => void;
  /** What the lowest layer shows, or `null` while the page's own colours are seen. */
  private painted: Cover["seen"] | null = null;
  private picture: StillPicture | null = null;
  private requests = 0;
  private size: WindowSize = { height: 0, width: 0 };
  private readonly urls: Readonly<Record<StillFile, string>>;

  public constructor({ onChange, onError, urls }: Readonly<StillLayerOptions>) {
    this.urls = urls;
    this.onChange = onChange;
    this.onError = onError;
    Object.assign(this.element.style, FILL);
    Object.assign(this.base.style, FILL);
    Object.assign(this.backing.style, { opacity: "0", position: "absolute" });
    this.element.append(this.base, this.backing);
  }

  public get isFading(): boolean {
    return this.covers.size > 0;
  }

  /** Everything that lies behind the text now, from the page's own colours up. */
  public seenOver(page: StillPicture): readonly SeenPicture[] {
    return [
      { ...(this.painted ?? { isBare: true, picture: page }), amount: 1 },
      ...[...this.covers].map(({ animation, seen }) => ({
        ...seen,
        amount: progressOf(animation),
      })),
    ];
  }

  public resize(size: WindowSize): void {
    this.size = size;

    if (this.picture === null) {
      return;
    }

    this.paint(this.picture);

    if (this.coming === null && !this.isSettled(this.picture)) {
      void this.bring(this.picture, ARRIVAL_FADE_MS);
    }
  }

  /**
   * Shows a picture at once, or its colours until its file is here. The first picture leaves the
   * page's own colours alone until then. Resolves once nothing more is on its way.
   */
  public async show(picture: StillPicture): Promise<void> {
    const isFirst = this.picture === null;
    const isSettled = this.isSettled(picture);

    this.picture = picture;

    if (isSettled || !isFirst) {
      this.paint(picture);
    }

    if (isSettled) {
      this.requests++;
      this.coming = null;
    } else {
      await this.bring(picture, ARRIVAL_FADE_MS);
    }
  }

  /** Paints only the colours of a picture, for when its file isn't there yet. */
  public wash(picture: StillPicture): void {
    this.requests++;
    this.coming = null;
    this.picture = null;
    this.painted = { isBare: true, picture };
    this.base.style.background = washOf(picture);
  }

  /** Fades to a picture once it has arrived. A newer request takes over from an older one. */
  public fadeTo(picture: StillPicture, duration: number): void {
    const next = this.coming ?? this.picture;

    if (next?.name !== picture.name || next.theme !== picture.theme) {
      void this.bring(picture, duration);
    }
  }

  /** Asks for a picture's file, after everything the page itself needs. */
  public async load(picture: StillPicture): Promise<void> {
    const file = stillFileFor(picture, this.size);

    if (this.files.has(file)) {
      return;
    }

    const image = new Image();

    image.fetchPriority = "low";
    image.src = this.urls[file];

    try {
      await image.decode();
      this.files.set(file, true);
    } catch (error) {
      this.files.set(file, false);
      this.onError(error);
    }
  }

  /**
   * The still has no weather of its own, so the text below the card gets a soft shadow, or mist, or
   * some of each while the light changes. On bare colours it would look like a spotlight, so it comes
   * and goes with the pictures.
   */
  public back(box: TextBox | null, { mist, opacity }: StillBacking): void {
    const { style } = this.backing;

    if (box === null) {
      style.opacity = "0";

      return;
    }

    const [x, y, width, height] = box;
    const dark = this.picture?.theme === "dark";
    const strength = dark ? 0.62 : 0.78;

    Object.assign(style, {
      background: [
        patch("255 238 220", strength * mist),
        patch(dark ? "16 20 44" : "30 42 92", strength * (1 - mist)),
      ].join(", "),
      height: "9rem",
      left: `calc(${x + width / 2}px - 13rem)`,
      opacity: String(opacity),
      top: `calc(${y + height / 2}px - 4.5rem)`,
      width: "26rem",
    });
  }

  private isSettled(picture: StillPicture): boolean {
    return this.files.has(stillFileFor(picture, this.size));
  }

  private async bring(picture: StillPicture, duration: number): Promise<void> {
    const request = ++this.requests;

    this.coming = picture;

    // A window that was turned meanwhile needs the file of the other shape.
    while (request === this.requests && !this.isSettled(picture)) {
      await this.load(picture);
    }

    if (request === this.requests) {
      this.coming = null;
      this.picture = picture;

      if (this.isAllBare(picture)) {
        this.paint(picture);
        this.onChange();
      } else {
        this.cover(picture, duration);
      }
    }
  }

  /** Bare colours change in one frame, like the page's own: halfway between two, no ink reads. */
  private isAllBare(next: StillPicture): boolean {
    return !this.isHere(next) && this.seenOver(next).every(({ isBare }) => isBare);
  }

  private cover(picture: StillPicture, duration: number): void {
    const next = document.createElement("div");

    Object.assign(next.style, FILL);
    this.place(next, picture);
    this.backing.before(next);

    const animation = next.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration,
      easing: "ease-in-out",
    });
    const cover = { animation, seen: { isBare: !this.isHere(picture), picture } };

    this.covers.add(cover);
    animation.onfinish = () => {
      this.covers.delete(cover);
      this.paint(picture);
      next.remove();
    };
    this.onChange();
  }

  private isHere(picture: StillPicture): boolean {
    return this.files.get(stillFileFor(picture, this.size)) === true;
  }

  private paint(picture: StillPicture): void {
    this.painted = { isBare: !this.isHere(picture), picture };
    this.place(this.base, picture);
  }

  private place(element: HTMLElement, picture: StillPicture): void {
    const { height, width } = this.size;
    const view = frameFor(this.size);
    const region = stillRegions[stillShapeFor(this.size)];
    const scale = width / view[2];
    const file = stillFileFor(picture, this.size);
    const image = this.isHere(picture) ? `url("${this.urls[file]}")` : "none";

    Object.assign(element.style, {
      backgroundImage: `${image}, ${washOf(picture)}`,
      backgroundPosition: `${(region[0] - view[0]) * scale}px ${(region[1] - view[1]) * scale}px, 0 0`,
      backgroundRepeat: "no-repeat",
      backgroundSize: `${region[2] * scale}px ${region[3] * scale}px, ${width}px ${height}px`,
    });
  }
}

function patch(colour: string, strength: number): string {
  return `radial-gradient(closest-side, rgb(${colour} / ${strength}), rgb(${colour} / ${0.8 * strength}) 38%, rgb(${colour} / 0))`;
}
