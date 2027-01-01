export interface FoldedText {
  isCut: boolean;
  text: string;
}

export interface TextRoom {
  hasRoomFor: (text: string) => boolean;
  hasRoomForCut: (text: string) => boolean;
}

const BLANK_LINES = /\s*\n\s*/g;
const PAUSES: ReadonlySet<string> = new Set([".", ",", ":", ";", "!", "?"]);
const LONGEST_WHOLE_WORD = 24;

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

function wordCuts(word: readonly Intl.SegmentData[]): number[] {
  const last = word.findLastIndex(({ segment }) => !PAUSES.has(segment));
  const ends = word.slice(0, last + 1).map(({ index, segment }) => index + segment.length);

  return word.length > LONGEST_WHOLE_WORD ? ends : ends.slice(-1);
}

function cutsOf(text: string): number[] {
  const cuts = [0];
  let word: Intl.SegmentData[] = [];

  for (const part of graphemes.segment(text)) {
    if (part.segment.trim() === "") {
      cuts.push(...wordCuts(word));
      word = [];
    } else {
      word.push(part);
    }
  }

  return [...cuts, ...wordCuts(word)];
}

function longestCut(text: string, { hasRoomForCut }: TextRoom): string {
  const cuts = cutsOf(text);
  const cutAt = (place: number) => text.slice(0, cuts[place]);
  let fitting = 0;
  let tooLong = cuts.length;

  while (tooLong - fitting > 1) {
    const middle = Math.floor((fitting + tooLong) / 2);

    if (hasRoomForCut(cutAt(middle))) {
      fitting = middle;
    } else {
      tooLong = middle;
    }
  }

  return cutAt(fitting);
}

export function foldText(text: string, room: TextRoom): FoldedText {
  const whole = text.trim();

  if (room.hasRoomFor(whole)) {
    return { isCut: false, text: whole };
  }

  const dense = whole.replace(BLANK_LINES, "\n");

  return room.hasRoomFor(dense)
    ? { isCut: false, text: dense }
    : { isCut: true, text: longestCut(dense, room) };
}
