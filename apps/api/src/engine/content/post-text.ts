export interface TextSpan {
  from: number;
  to: number;
}

export interface PostText {
  mentions: readonly TextSpan[];
  post: string;
  unnamed: string;
}

export const LINK =
  /https?:|www\.|[\p{L}\p{N}]\.(?:com|io|co|net|org|ai|app|dev|example)\b|(?:^|\s)@\w/iu;
export const COVER = "_";

const ARTICLE = /^the\s+/i;
const PATTERN_SIGN = /[\\^$.*+?()[\]{}|/]/g;
const JOINED_ON = String.raw`[\p{sc=Han}\p{sc=Hangul}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]`;
const IN_WORD = String.raw`[[\p{L}\p{N}_]--${JOINED_ON}]`;
const GOES_ON = {
  word: {
    before: String.raw`[@#]|${IN_WORD}\.?`,
    after: String.raw`\.?${IN_WORD}|,\p{N}`,
  },
  address: {
    before: String.raw`[\/=&?%+~\-]|\]\(|[@#]|${IN_WORD}\.?`,
    after: String.raw`\/|[?#:=&@%+~\-]?\.?${IN_WORD}`,
  },
};

export function withPlainApostrophes(text: string): string {
  return text.replace(/[’‘]/g, "'");
}

export function withPlainMarks(text: string): string {
  return withPlainApostrophes(text.replace(/[“”]/g, '"'));
}

function withoutArticle(name: string): string {
  return name.replace(ARTICLE, "");
}

function hasCapital(text: string): boolean {
  return text !== text.toLowerCase();
}

export function isSpeltAsName(words: string, publisher: string): boolean {
  return (
    LINK.test(publisher) ||
    !hasCapital(withoutArticle(publisher)) ||
    hasCapital(withoutArticle(words))
  );
}

function escaped(word: string): string {
  return word.replace(PATTERN_SIGN, String.raw`\$&`);
}

function patternOf(publisher: string): RegExp {
  const name = withPlainMarks(publisher);
  const { after, before } = LINK.test(name) ? GOES_ON.address : GOES_ON.word;
  const article = ARTICLE.test(name) ? String.raw`(?:the\s+)?` : "";
  const words = withoutArticle(name)
    .split(/\s+/)
    .map(escaped)
    .join(String.raw`\s+`);

  return new RegExp(`(?<!${before})${article}${words}(?!${after})`, "giv");
}

function mentionsOf(post: string, publisher: string): TextSpan[] {
  const mentions = Array.from(
    withPlainMarks(post).matchAll(patternOf(publisher)),
    ({ 0: { length }, index }) => ({ from: index, to: index + length }),
  );
  const capitalised = mentions.filter(({ from, to }) =>
    hasCapital(withoutArticle(post.slice(from, to))),
  );

  return hasCapital(withoutArticle(publisher)) && capitalised.length > 0 ? capitalised : mentions;
}

export function readPost(post: string, publisher: string): PostText {
  const mentions = mentionsOf(post, publisher);

  return {
    mentions,
    post,
    unnamed: mentions.reduce(
      (text, { from, to }) => text.slice(0, from) + COVER.repeat(to - from) + text.slice(to),
      post,
    ),
  };
}

export function plainMarked({ post, unnamed, ...text }: PostText): PostText {
  return {
    ...text,
    post: withPlainApostrophes(post),
    unnamed: withPlainApostrophes(unnamed),
  };
}

export function wordsAt(pattern: RegExp, { post, unnamed }: PostText): string | undefined {
  const found = pattern.exec(unnamed);
  return found === null ? undefined : post.slice(found.index, found.index + found[0].length);
}
