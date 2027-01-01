const WIRE_IN_CAPITALS = String.raw`(?:ACCESS\s?(?:NEWS)?WIRE|BUSINESS\s?WIRE|EIN\s?PRESSWIRE|EZ\s?NEWSWIRE|GLOBE\s?NEWSWIRE|PR\s?NEWSWIRE)`;
const WIRE = String.raw`(?:ACCESS\s?(?:News)?wire|Business\s?Wire|EIN\s?Presswire(?:\.com)?|EZ\s?Newswire|Globe\s?Newswire|Newsfile(?:\s?Corp\.?)?|PR\s?Newswire)`;
const DATED_WIRE = String.raw`\s*${WIRE}(?:\s*-[^/)\n]*)?\s*`;
const REST_OF_LAST_LINE = String.raw`[^\n]{1,120}(?:\n\s*View\b[^\n]*)?\s*$`;

const MARKS: readonly RegExp[] = [
  new RegExp(String.raw`\(\s*${WIRE_IN_CAPITALS}\s*\)\s*[-–—]`),
  new RegExp(String.raw`(?:[-–—]|\b20\d\d)\s*\(${DATED_WIRE}\)\s*[-–—]`, "i"),
  new RegExp(String.raw`/${DATED_WIRE}/`, "i"),
  new RegExp(String.raw`\bvia\s${WIRE}\s*(?:$|\n|View\b)`, "i"),
  /(?:^|[\n.!?:)#]\s*)(?:Media Contact|MEDIA CONTACT)[sS]?\b[\s\S]{0,300}$/,
  new RegExp(String.raw`(?<![A-Z]\s)\bSOURCE:${REST_OF_LAST_LINE}`),
];

export function isPressRelease(description: string): boolean {
  return MARKS.some((mark) => mark.test(description));
}
