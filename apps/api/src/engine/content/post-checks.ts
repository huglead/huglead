import {
  COVER,
  isSpeltAsName,
  LINK,
  plainMarked,
  type PostText,
  readPost,
  type TextSpan,
  withPlainApostrophes,
  withPlainMarks,
  wordsAt,
} from "./post-text.js";

export interface PostProblem {
  code: string;
  sentence: string;
}

interface ProblemList<TCode extends string> {
  at: (code: TCode, details: ReadonlyArray<string | undefined>) => PostProblem[];
  when: (isWrong: boolean, code: TCode) => PostProblem[];
}

interface WrittenFact {
  quote: string;
}

export interface WrittenPost {
  facts: readonly WrittenFact[];
  post: string;
}

interface Figure {
  at: number;
  isShare: boolean;
  raw: string;
  readings: readonly string[];
  scale: number;
}

interface PostWord {
  at: number;
  isName: boolean;
  word: string;
}

export interface PostSource {
  instructions: string;
  offer: string;
  previousPosts: readonly string[];
  publisher: string;
  text: string;
  title: string;
}

const COPIED_WORDS = 10;
const LONGEST_QUOTED_TERM = 3;

const HASHTAG = /(?:^|\s)#\p{L}/u;
const DASH = /\s[–—-]\s|\w—\w/u;
const BAIT =
  /\b(?:comment|type|reply)\s+(?:with\s+)?["“'][^"”']{1,20}["”']|\brepost (?:for|if|this)|\bfollow (?:me|us|for)|\blike (?:if|and)|\btag (?:a|someone)|\bDM (?:me|us)\b|link in (?:the )?(?:bio|comments|first)/i;
const CLAIMED =
  /\b(?:I|we)(?:'ve| have)? (?:just |once |also |recently |never |finally )?(?:tried|tested|used|built|made|spent|asked|saw|got|ran|launched|switched|noticed|lost|found|learned|learnt|started|stopped|hired|met|talked|spoke|remember|did|went|bought|sold|worked)\b|\b(?:my|our) (?:team|co-?founder|company|startup|friend|boss|old job|last job)\b|\b(?:our|my) (?:customers|clients|users|patients|data|numbers)\b|\bwe(?:'ve| have) (?:seen|helped|worked|found|been|had)\b|\bi(?:'ve| have) (?:seen|helped|worked|found|been|had)\b|\b(?:last|this) (?:week|month|year),? (?:we|i|a (?:client|customer))\b|\ba (?:client|customer|patient|friend) (?:of ours|of mine|told|asked|said)\b/i;
const COVERAGE =
  /\b(?:the|this|an?|one|recent|new) (?:news )?(?:article|news story|write-up|news report|press release)\b|\b(?:told|tells|spoke (?:to|with)|in an interview with) (?:reporters|journalists|the (?:paper|magazine|site|outlet))\b|\breportedly\b|\breports? (?:say|says|suggest)\b|\bI (?:just )?(?:read|saw) (?:that|this|about|an?)\b|\bin the news\b/i;
const NOT_THIS_BUT_THAT =
  /\b(?:that|this|it)(?:'s| is| was) (?:not|never)\b[^.!?\n]{1,50}[.,]\s+(?:that|this|it)(?:'s| is| was)\b|\b(?:isn't|wasn't|is not|was not|was never)\b[^.!?\n]{1,50}[.,]\s+(?:(?:that|this|it)(?:'s| is| was)\b|[^.!?\n]{1,50}\b(?:is|was)\.)/i;
const OFFER = /\bfree (?:trial|for|days|weeks)|\bfirst two weeks free/i;
const PRICE = /[$£€]\s?\d/;
const QUOTE = /[“"]([^”"]+)[”"]/g;
const NUMBER = /\d[\d.,]*\d|\d/g;
const LIST_NUMBER = /^\s*\d+[/.)]\s/gm;
const DECIMAL_COMMA = /^\d+,\d{1,2}$/;
const THOUSANDS_WITH_DOTS = /^\d{1,3}(?:\.\d{3})+$/;
const TRAILING_ZEROS = /\.0+$/;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'.,%-]*/gu;
const NOT_IN_A_WORD = /[^\p{L}\p{N}]/gu;

const ROUNDED_BY = ["00", "000", "000000"];
const ABOUT = /\b(?:about|around|roughly) [$£€]?$/i;
const SCALES = [
  { scale: 3, word: /^(?:[\s-]?thousand|k)\b/i },
  { scale: 6, word: /^(?:[\s-]?(?:million|mn)|m)\b/i },
  { scale: 9, word: /^(?:[\s-]?(?:billion|bn)|b)\b/i },
  { scale: 12, word: /^[\s-]?(?:trillion|tn)\b/i },
];
const SHARE = /^\s?(?:%|per ?cent\b)/i;
const YEAR = /^(?:19|20)\d{2}$/;
const MOST_ROUNDED_OFF = 0.1;

const SPELLED_NUMBERS: Readonly<Record<string, readonly string[] | undefined>> = {
  one: ["1"],
  two: ["2"],
  three: ["3"],
  four: ["4"],
  five: ["5"],
  six: ["6"],
  seven: ["7"],
  eight: ["8"],
  nine: ["9"],
  ten: ["10"],
  eleven: ["11"],
  twelve: ["12"],
  first: ["1"],
  second: ["2"],
  third: ["33", "3"],
  fourth: ["4"],
  quarter: ["25"],
  half: ["50"],
  million: ["1000000"],
};

const SENTENCE_START = /(?:^|[.!?:"“(\n])\s*$/;
const SAYS = /^(?:'s|’s)?\s+(?:says?|said|reports?|reported|writes|wrote|found|asked|counted)\b/i;
const STANDS_ALONE = /^\s*(?:[):]|\.?\s*$)/;
const COUNTED =
  /\b(\d{1,2}) (?:\p{L}+ )?(?:things|steps|ways|rules|questions|checks|reasons|parts|moves)\b/gu;
const LISTED = /^\s*(?:\d+[/.)]|[→>•])\s/gm;

const BANNED_PHRASES = [
  "game changer",
  "game-changer",
  "delve",
  "in today's",
  "fast-paced",
  "landscape",
  "unlock",
  "unleash",
  "elevate",
  "supercharge",
  "seamless",
  "leverage",
  "revolutioni",
  "let that sink in",
  "here's the thing",
  "the truth is",
  "the takeaway",
  "key takeaway",
  "wake-up call",
  "wake up call",
  "it's not just",
  "isn't just",
  "not just a",
  "more than just",
  "a stark reminder",
  "a reminder that",
  "food for thought",
  "buckle up",
  "in conclusion",
  "navigate the",
  "testament to",
  "at the end of the day",
  "hot take",
  "unpopular opinion",
  "read that again",
  "crucial",
  "robust",
  "harness",
  "underscores",
  "highlights the importance",
  "thoughts?",
  "agree?",
];

export function problemsNamed<TCode extends string>(
  sentences: Readonly<Record<TCode, string>>,
): ProblemList<TCode> {
  return {
    at: (code, details) =>
      details
        .filter((detail) => detail !== undefined)
        .map((detail) => ({ code, sentence: `${sentences[code]}: ${detail}` })),
    when: (isWrong, code) => (isWrong ? [{ code, sentence: `${sentences[code]}.` }] : []),
  };
}

const problems = problemsNamed({
  banned_phrase: "The post used a worn-out phrase",
  bad_fact_quote: "A quote in facts is not word for word from the story",
  begs: "The post asked for comments, follows, reposts, likes or messages",
  claimed_experience:
    "The post claimed something about the company, its customers or its past that `company` does not say",
  copied: "The post repeated 10 or more words in a row from the story outside quotation marks",
  copied_prompt: "The post repeated 10 or more words in a row from your instructions",
  dash: "The post joined two thoughts with a dash",
  empty: "The post was missing",
  hashtag: "The post had a hashtag",
  invented_quote: "The post put words in quotation marks that the story does not have",
  link: "The post had a link, a web address or an @handle",
  names_source:
    "The post mentioned where the story was published. Tell it as something that happened, without the publisher, an article, a report about it or an interview. It said",
  not_this_but_that: "The post said what something is not before saying what it is",
  number: "The post had a number that is not in the story",
  offer: "The post named the price, the offer or a free trial",
});

function plain(text: string): string {
  return withPlainMarks(text).replace(/\s+/g, " ").toLowerCase();
}

function withoutOuterMarks(text: string): string {
  return plain(text).replace(/^[\s.,]+|[\s.,!?]+$/g, "");
}

function wordsOf(text: string): string[] {
  return (withPlainApostrophes(text.toLowerCase()).match(WORD) ?? [])
    .map((word) => word.replace(NOT_IN_A_WORD, ""))
    .filter((word) => word !== "");
}

function numbersOf(text: string): string[] {
  return (text.match(NUMBER) ?? []).map((raw) => raw.replace(/,/g, "").replace(TRAILING_ZEROS, ""));
}

function quotesOf({ unnamed }: PostText): TextSpan[] {
  return Array.from(unnamed.matchAll(QUOTE), ({ 0: { length }, index }) => ({
    from: index + 1,
    to: index + length - 1,
  }));
}

function withoutQuotes(text: PostText): PostText {
  return { ...text, unnamed: text.unnamed.replace(QUOTE, (quote) => COVER.repeat(quote.length)) };
}

function quoteProblems(
  text: PostText,
  facts: readonly WrittenFact[],
  { publisher, title, text: article }: PostSource,
): PostProblem[] {
  const told = plain(`${title}\n${article}`);
  const isInvented = (quote: string) => !told.includes(withoutOuterMarks(quote));
  const isOnlyName = (quote: string) => wordsOf(readPost(quote, publisher).unnamed).length === 0;
  const sentences = quotesOf(text)
    .filter(
      ({ from, to }) => text.unnamed.slice(from, to).split(/\s+/).length > LONGEST_QUOTED_TERM,
    )
    .map(({ from, to }) => text.post.slice(from, to));
  const factQuotes = facts.map(({ quote }) => quote).filter((quote) => !isOnlyName(quote));

  return [
    ...problems.at("invented_quote", sentences.filter(isInvented)),
    ...problems.at("bad_fact_quote", factQuotes.filter(isInvented)),
  ];
}

function readingsOf(raw: string): string[] {
  return [
    raw.replace(/,/g, ""),
    ...(DECIMAL_COMMA.test(raw) ? [raw.replace(",", ".")] : []),
    ...(THOUSANDS_WITH_DOTS.test(raw) ? [raw.replace(/\./g, "")] : []),
  ].map((reading) => reading.replace(TRAILING_ZEROS, ""));
}

function timesTen(figure: string, power: number): number {
  return Number(`${figure}e${String(power)}`);
}

function figuresIn(text: string): Figure[] {
  return Array.from(text.matchAll(NUMBER), ({ 0: raw, index: at }) => {
    const rest = text.slice(at + raw.length);

    return {
      at,
      isShare: SHARE.test(rest),
      raw,
      readings: readingsOf(raw),
      scale: SCALES.find(({ word }) => word.test(rest))?.scale ?? 0,
    };
  });
}

function lastPlaceOf(reading: string, isAbout: boolean): number {
  const [whole = "", decimals = ""] = reading.split(".");
  const zeros = isAbout && decimals === "" ? whole.length - whole.replace(/0+$/, "").length : 0;

  return zeros - decimals.length;
}

function isRounded(told: Figure, isAbout: boolean, figure: Figure): boolean {
  const isRounding = (reading: string, original: string) => {
    const place = told.scale + lastPlaceOf(reading, isAbout);
    const amount = timesTen(reading, told.scale);
    const exact = timesTen(original, figure.scale);

    return (
      Math.round(timesTen(original, figure.scale - place)) ===
        timesTen(reading, told.scale - place) &&
      Math.abs(amount - exact) <= exact * MOST_ROUNDED_OFF
    );
  };

  return (
    told.isShare === figure.isShare &&
    told.readings.some((reading) =>
      figure.readings.some((original) => isRounding(reading, original)),
    )
  );
}

function unknownNumbers(post: string, story: string): string[] {
  const figures = figuresIn(story);
  const known = new Set([
    ...figures.flatMap(({ readings }) => readings),
    ...wordsOf(story).flatMap((word) => SPELLED_NUMBERS[word] ?? []),
  ]);
  const roundable = figures.filter(({ raw }) => !YEAR.test(raw));
  const isKnown = (number: string) =>
    known.has(number) || ROUNDED_BY.some((zeros) => known.has(`${number}${zeros}`));

  const items = post.match(LISTED)?.length ?? 0;
  const told = post
    .replace(LIST_NUMBER, "")
    .replace(COUNTED, (counted, count: string) => (Number(count) <= items ? "" : counted));

  return figuresIn(told)
    .filter((figure) => {
      const isAbout = ABOUT.test(told.slice(0, figure.at));

      return !(
        figure.readings.some(isKnown) ||
        roundable.some((original) => isRounded(figure, isAbout, original))
      );
    })
    .map(({ raw }) => raw);
}

function sourceNamedIn(text: PostText, { publisher, title }: PostSource): string | undefined {
  const isNamedIn = (told: string, { from, to }: TextSpan) =>
    isSpeltAsName(told.slice(from, to), publisher);
  const isInStory = readPost(title, publisher).mentions.some((mention) =>
    isNamedIn(title, mention),
  );
  const isPlainWord = !/\s/.test(publisher.replace(/^the\s+/i, ""));
  const mayBeWord = ({ from, to }: TextSpan) => {
    const rest = text.post.slice(to);
    const isSource = SAYS.test(rest) || STANDS_ALONE.test(rest);
    return isPlainWord && !isSource && SENTENCE_START.test(text.post.slice(0, from));
  };
  const named = text.mentions.find(
    (mention) => isNamedIn(text.post, mention) && !mayBeWord(mention),
  );

  return isInStory || named === undefined
    ? wordsAt(COVERAGE, text)
    : text.post.slice(named.from, named.to);
}

function namesOffer(post: string, offer: string): boolean {
  const namesPrice = (number: string) => new RegExp(`[$£€]\\s?${number}\\b`).test(post);
  return OFFER.test(post) || (PRICE.test(post) && numbersOf(offer).some(namesPrice));
}

function postWordsOf({ post, unnamed }: PostText): PostWord[] {
  return Array.from(withPlainApostrophes(post).matchAll(WORD), ({ 0: found, index: at }) =>
    wordsOf(found).map((word) => ({ at, isName: unnamed[at] === COVER, word })),
  ).flat();
}

function copiedPassages(words: readonly PostWord[], original: string): string | undefined {
  const told = ` ${wordsOf(original).join(" ")} `;
  const ownWords = words.flatMap(({ isName }, at) => (isName ? [] : [at]));
  const wordsIn = ({ from, to }: TextSpan) =>
    words
      .slice(from, to)
      .map(({ word }) => word)
      .join(" ");
  const isTold = (span: TextSpan) => told.includes(` ${wordsIn(span)} `);
  const isNameAt = (at: number) => words[at]?.isName === true;
  const passages: TextSpan[] = [];

  ownWords.forEach((from, start) => {
    const own = ownWords.slice(start, start + COPIED_WORDS);
    const run = { from, to: Math.max(...own) + 1 };

    if (own.length < COPIED_WORDS || !isTold(run)) {
      return;
    }

    while (isNameAt(run.from - 1) && isTold({ ...run, from: run.from - 1 })) {
      run.from -= 1;
    }

    while (isNameAt(run.to) && isTold({ ...run, to: run.to + 1 })) {
      run.to += 1;
    }

    const passage = passages.at(-1);

    if (passage === undefined || run.from > passage.to) {
      passages.push(run);
    } else {
      passage.to = run.to;
    }
  });

  return passages.length === 0
    ? undefined
    : passages.map((passage) => `"${wordsIn(passage)}"`).join(" and ");
}

export function commonProblems(
  text: PostText,
  facts: readonly WrittenFact[],
  source: PostSource,
): PostProblem[] {
  const { post, unnamed } = text;
  const story = `${source.title}\n${source.text}`;
  const quotes = quotesOf(text);
  const words = postWordsOf(text);
  const unquoted = words.filter(({ at }) => !quotes.some(({ from, to }) => at >= from && at < to));

  if (post === "") {
    return problems.when(true, "empty");
  }

  return [
    ...problems.when(LINK.test(unnamed), "link"),
    ...problems.when(HASHTAG.test(unnamed), "hashtag"),
    ...problems.when(DASH.test(unnamed), "dash"),
    ...problems.at("begs", [wordsAt(BAIT, text)]),
    ...problems.at("claimed_experience", [wordsAt(CLAIMED, plainMarked(withoutQuotes(text)))]),
    ...problems.at("not_this_but_that", [wordsAt(NOT_THIS_BUT_THAT, plainMarked(text))]),
    ...problems.at(
      "banned_phrase",
      BANNED_PHRASES.filter((phrase) => plain(withoutQuotes(text).unnamed).includes(phrase)),
    ),
    ...problems.at("names_source", [sourceNamedIn(text, source)]),
    ...quoteProblems(text, facts, source),
    ...problems.at("number", unknownNumbers(unnamed, story)),
    ...problems.when(namesOffer(unnamed, source.offer), "offer"),
    ...problems.at("copied", [copiedPassages(unquoted, story)]),
    ...problems.at("copied_prompt", [copiedPassages(words, source.instructions)]),
  ];
}
