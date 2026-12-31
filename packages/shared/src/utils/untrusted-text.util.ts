// A joiner stays only between two emoji. Anywhere else it can hide something from the reader.
const INVISIBLE_CHARACTERS =
  /(?!(?<=\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)\u200D(?=\p{Extended_Pictographic}))(?![\n\t])[\p{Cc}\p{Cf}\p{Cs}\p{Variation_Selector}]/gu;
const EMOJI =
  /\p{Regional_Indicator}{2}|[\d#*]\u20E3|\p{Extended_Pictographic}\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}?)*/gu;
// The longest step by which an emoji goes on past the limit: a joiner and the next emoji.
const LOOK_AHEAD = "\u200D\u{1F4BB}".length;

function cutBeforeEmoji(text: string, maxLength: number): number {
  for (const { 0: emoji, index } of text.slice(0, maxLength + LOOK_AHEAD).matchAll(EMOJI)) {
    if (index + emoji.length > maxLength) {
      return Math.min(index, maxLength);
    }
  }

  return maxLength;
}

export function cleanUntrustedText(text: string, maxLength: number): string {
  const cleaned = text
    .replace(INVISIBLE_CHARACTERS, "")
    .normalize("NFC")
    // NFC can turn an emoji and a combining mark into another sign, which leaves its joiner alone.
    .replace(INVISIBLE_CHARACTERS, "")
    .trim();

  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  const cut = cleaned.slice(0, cutBeforeEmoji(cleaned, maxLength));

  return cut.isWellFormed() ? cut : cut.slice(0, -1);
}
