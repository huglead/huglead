import { type PostProblem, problemsNamed } from "./post-checks.js";
import { type PostText, withPlainApostrophes } from "./post-text.js";

const MAX_FIRST_LINE_LENGTH = 140;
const MAX_LENGTH = 1300;
const MIN_LENGTH = 200;
const MAX_PARAGRAPH_LENGTH = 320;
const NAMED_PARAGRAPH_LENGTH = 40;

const QUOTED = /[“"][^”"]+[”"]/g;
const MARKDOWN = /\*\*|^#{1,3}\s|`/m;
const ONE_PERSON =
  /(?<![\p{L}\p{N}]|\b(?:Act|Article|Class|Part|Phase|Stage|Tier|Title|Type|War) )(?:I(?:'(?:d|m|ve|ll))?|[Mm]y|[Ii]ch|[Mm]ein(?:e[rnms]?)?)(?![\p{L}\p{N}'/&.])/u;

const problems = problemsNamed({
  long_first_line: `The first line must stand alone and be under ${String(MAX_FIRST_LINE_LENGTH)} characters, followed by an empty line; its length was`,
  long_paragraph: `A paragraph was longer than ${String(MAX_PARAGRAPH_LENGTH)} characters; split it with an empty line. It starts with`,
  markdown: "LinkedIn shows markdown as raw signs, so write without ** or # or backticks",
  one_person: 'The post speaks for a company, so write "we" and "our". It said',
  same_opening: "The first line repeats the first line of a previous post",
  too_long: `The post was longer than ${String(MAX_LENGTH)} characters. Its length was`,
  too_short: `The post was shorter than ${String(MIN_LENGTH)} characters. Its length was`,
});

function firstLineOf(post: string): string {
  return post.split("\n", 1).join("");
}

function openingOf(post: string): string {
  return withPlainApostrophes(firstLineOf(post).toLowerCase())
    .replace(/[^\p{L}\p{N}' ]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function lengthWhen(isWrong: boolean, text: string): string[] {
  return isWrong ? [String(text.length)] : [];
}

export function linkedinProblems(
  { post, unnamed }: PostText,
  previousPosts: readonly string[],
): PostProblem[] {
  const firstLine = firstLineOf(post);
  const longParagraphs = post
    .split(/\n\s*\n/)
    .filter((text) => text.length > MAX_PARAGRAPH_LENGTH && !text.includes("\n"));
  const ownWords = withPlainApostrophes(unnamed).replace(QUOTED, "");
  const isOpeningUsed = previousPosts.some((earlier) => openingOf(earlier) === openingOf(post));

  return [
    ...problems.at("too_long", lengthWhen(post.length > MAX_LENGTH, post)),
    ...problems.at("too_short", lengthWhen(post.length < MIN_LENGTH, post)),
    ...problems.at(
      "long_first_line",
      lengthWhen(firstLine.length > MAX_FIRST_LINE_LENGTH, firstLine),
    ),
    ...problems.at(
      "long_paragraph",
      longParagraphs.map((text) => `${text.slice(0, NAMED_PARAGRAPH_LENGTH)}…`),
    ),
    ...problems.when(MARKDOWN.test(unnamed), "markdown"),
    ...problems.at("one_person", [ONE_PERSON.exec(ownWords)?.[0]]),
    ...problems.when(isOpeningUsed, "same_opening"),
  ];
}
