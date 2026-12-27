export const CARD = { height: 560, padding: 44, width: 1200, x: 960, y: 400 } as const;
export const BUBBLE_SCALE = 4.5;
export const BUBBLE_HEIGHT = 68;
export const BUTTON_SCALE = 3;
export const BUTTON = { height: 36, width: 96 } as const;
export const HEADER_HEIGHT = 108;
export const LINE_HEIGHT = 130;
export const TAG_SIZE = 136;

const left = CARD.x - CARD.width / 2;
const top = CARD.y - CARD.height / 2;

export const COPY_POINT = {
  x: left + CARD.width - CARD.padding - (BUTTON.width * BUTTON_SCALE) / 2 + 74,
  y: top + CARD.padding + HEADER_HEIGHT / 2 + 24,
};

// The wordmark's "h" is the logo's own glyph: the tag lands on it and melts into it.
export const TAG_SLOT = {
  size: 124,
  x: left + CARD.padding + 42,
  y: top + CARD.padding + 41,
};

const TEXT_TOP =
  CARD.padding +
  HEADER_HEIGHT +
  (CARD.height - 2 * CARD.padding - HEADER_HEIGHT - 2 * LINE_HEIGHT) / 2;

export const ASK_START = { x: left + CARD.padding, y: top + TEXT_TOP + 2 * LINE_HEIGHT - 22 };
