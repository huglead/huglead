const WIRE_IN_CAPITALS =
  /\b(?:ACCESS\s?NEWSWIRE|ACCESSWIRE|BUSINESS\s?WIRE|EIN\s?PRESSWIRE|EZ\s?NEWSWIRE|GLOBE\s?NEWSWIRE|PR\s?NEWSWIRE)\b/;

const WIRE = String.raw`(?:ACCESS\s?Newswire|Business\s?Wire|EIN\s?Presswire(?:\.com)?|EZ\s?Newswire|Globe\s?Newswire|Newsfile(?:\s?Corp\.?)?|PR\s?Newswire)`;
const DATED_WIRE = String.raw`\s*${WIRE}(?:\s*-[^/)\n]*)?\s*`;

const MARKS: readonly RegExp[] = [
  WIRE_IN_CAPITALS,
  new RegExp(String.raw`/${DATED_WIRE}/`, "i"),
  new RegExp(String.raw`\(${DATED_WIRE}\)\s*[-–—]`, "i"),
  new RegExp(String.raw`\bvia\s${WIRE}\s*(?:$|\n|View\b)`, "i"),
  /(?:^|[\n.!?:)#]\s*)(?:Media Contact|MEDIA CONTACT)[sS]?\b/,
  /(?<![A-Z]\s)\bSOURCE:/,
];

export function isPressRelease(description: string): boolean {
  return MARKS.some((mark) => mark.test(description));
}
