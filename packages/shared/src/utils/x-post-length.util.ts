const EMOJI = String.raw`\p{RGI_Emoji}`;
const LINK = /https?:\/\/\S+/g;
const LINK_LENGTH = 23;
const EMOJI_LENGTH = 2;
const TWICE_COUNTED = /[\u{1100}-\u{1FFF}\u{200E}\u{200F}\u{2020}-\u{2031}\u{2038}-\u{10FFFF}]/gu;

export function xPostLength(post: string): number {
  const text = post.normalize("NFC");
  const links = text.match(LINK) ?? [];
  const withoutLinks = text.replace(LINK, "");
  const emoji = new RegExp(EMOJI, "gv");
  const emojiCount = withoutLinks.match(emoji)?.length ?? 0;
  const signs = withoutLinks.replace(emoji, "");
  const twiceCounted = signs.match(TWICE_COUNTED) ?? [];

  return (
    links.length * LINK_LENGTH +
    emojiCount * EMOJI_LENGTH +
    Array.from(signs).length +
    twiceCounted.length
  );
}
