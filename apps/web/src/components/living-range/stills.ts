import type { TextBox } from "./backing";
import type { SeenPicture } from "./crossing";
import { frameFor, stillRegions, stillShapeFor, type StillShape, type WindowSize } from "./frame";
import { progressOf } from "./maths";
import type { StillName, StillPicture } from "./steps";
import { washOf } from "./wash";

const FILL = { height: "100%", inset: "0", position: "absolute", width: "100%" };

const ARRIVAL_FADE_MS = 700;

const FADED_TOP = 0.1;
const TOP_FADE = `linear-gradient(transparent, black ${100 * FADED_TOP}%)`;

export type StillFile =
  `dark-${Exclude<StillName, "morning">}-${StillShape}` | `light-${StillName}-${StillShape}`;

export function stillFileFor({ name, theme }: StillPicture, size: WindowSize): StillFile {
  const shape = stillShapeFor(size);

  return theme === "light"
    ? `light-${name}-${shape}`
    : `dark-${name === "morning" ? "gold" : name}-${shape}`;
}

export function decodeStill(url: string, priority: "high" | "low"): Promise<HTMLImageElement> {
  const image = new Image();

  image.fetchPriority = priority;
  image.src = url;

  return image.decode().then(() => image);
}

interface Cover {
  readonly animation: Animation;
  readonly seen: Omit<SeenPicture, "amount">;
}

interface Sheet {
  readonly element: HTMLElement;
  readonly image: HTMLElement;
}

interface StillBacking {
  readonly mist: number;
  readonly opacity: number;
}

interface StillLayerOptions {
  onChange: () => void;
  onError: (error: unknown) => void;
  ready?: Iterable<StillFile>;
  urls: Readonly<Record<StillFile, string>>;
}

export class StillLayer {
  public readonly element = document.createElement("div");
  private readonly backing = document.createElement("div");
  private readonly base = createSheet();
  private readonly covers = new Set<Cover>();
  private coming: StillPicture | null = null;
  private readonly files: Map<StillFile, boolean>;
  private readonly onChange: () => void;
  private readonly onError: (error: unknown) => void;
  private painted: Cover["seen"] | null = null;
  private picture: StillPicture | null = null;
  private requests = 0;
  private size: WindowSize = { height: 0, width: 0 };
  private readonly urls: Readonly<Record<StillFile, string>>;

  public constructor({ onChange, onError, ready = [], urls }: Readonly<StillLayerOptions>) {
    this.files = new Map([...ready].map((file) => [file, true]));
    this.urls = urls;
    this.onChange = onChange;
    this.onError = onError;
    Object.assign(this.element.style, FILL);
    Object.assign(this.backing.style, { opacity: "0", position: "absolute" });
    this.element.append(this.base.element, this.backing);
  }

  public get isFading(): boolean {
    return this.covers.size > 0;
  }

  public seenOver(page: StillPicture): readonly SeenPicture[] {
    return [
      { ...(this.painted ?? { isBare: true, picture: page }), amount: 1 },
      ...[...this.covers].map(({ animation, seen }) => ({
        ...seen,
        amount: progressOf(animation),
      })),
    ];
  }

  public resize(size: WindowSize, isSeen = true): void {
    this.size = size;

    if (this.picture === null) {
      return;
    }

    this.paint(this.picture);

    if (isSeen && this.coming === null && !this.isSettled(this.picture)) {
      void this.bring(this.picture, ARRIVAL_FADE_MS);
    }
  }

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

  public wash(picture: StillPicture): void {
    this.requests++;
    this.coming = null;
    this.picture = null;
    this.painted = { isBare: true, picture };
    this.base.element.style.background = washOf(picture);
    this.base.image.style.backgroundImage = "none";
  }

  public fadeTo(picture: StillPicture, duration: number): void {
    const next = this.coming ?? this.picture;

    if (next?.name !== picture.name || next.theme !== picture.theme) {
      void this.bring(picture, duration);
    }
  }

  public async load(picture: StillPicture): Promise<void> {
    const file = stillFileFor(picture, this.size);

    if (this.files.has(file)) {
      return;
    }

    try {
      await decodeStill(this.urls[file], "low");
      this.files.set(file, true);
    } catch (error) {
      this.files.set(file, false);
      this.onError(error);
    }
  }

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

  private isAllBare(next: StillPicture): boolean {
    return !this.isHere(next) && this.seenOver(next).every(({ isBare }) => isBare);
  }

  private cover(picture: StillPicture, duration: number): void {
    const next = createSheet();

    this.place(next, picture);
    this.backing.before(next.element);

    const animation = next.element.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration,
      easing: "ease-in-out",
    });
    const cover = { animation, seen: { isBare: !this.isHere(picture), picture } };

    this.covers.add(cover);
    animation.onfinish = () => {
      this.covers.delete(cover);
      this.paint(picture);
      next.element.remove();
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

  private place({ element, image }: Sheet, picture: StillPicture): void {
    const { height, width } = this.size;
    const view = frameFor(this.size);
    const shape = stillShapeFor(this.size);
    const region = stillRegions[shape];
    const scale = width / view[2];
    const file = stillFileFor(picture, this.size);
    const top = (region[1] - view[1]) * scale;
    const tallness = region[3] * scale;
    const solidFrom = shape === "portrait" ? Math.max(0, top + FADED_TOP * tallness) : 0;

    Object.assign(element.style, {
      backgroundImage: washOf(picture, solidFrom),
      backgroundRepeat: "no-repeat",
      backgroundSize: `${width}px ${height}px`,
    });
    Object.assign(image.style, {
      backgroundImage: this.isHere(picture) ? `url("${this.urls[file]}")` : "none",
      height: `${tallness}px`,
      left: `${(region[0] - view[0]) * scale}px`,
      maskImage: shape === "portrait" ? TOP_FADE : "none",
      top: `${top}px`,
      width: `${region[2] * scale}px`,
    });
  }
}

function createSheet(): Sheet {
  const element = document.createElement("div");
  const image = document.createElement("div");

  Object.assign(element.style, FILL);
  Object.assign(image.style, { backgroundSize: "100% 100%", position: "absolute" });
  element.append(image);

  return { element, image };
}

function patch(colour: string, strength: number): string {
  return `radial-gradient(closest-side, rgb(${colour} / ${strength}), rgb(${colour} / ${0.8 * strength}) 38%, rgb(${colour} / 0))`;
}
