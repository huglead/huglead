const ENDING = ".com";
const LABEL = /^(?!..--)[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/;

export type DomainNameProblem = "characters" | "ending";

export type DomainNameReading =
  { name: string; problem: null } | { name: null; problem: DomainNameProblem };

export function readDomainName(text: string): DomainNameReading {
  const typed = text.trim().toLowerCase();
  const name = typed.includes(".") ? typed : `${typed}${ENDING}`;

  if (!name.endsWith(ENDING)) {
    return { name: null, problem: "ending" };
  }

  return LABEL.test(name.slice(0, -ENDING.length))
    ? { name, problem: null }
    : { name: null, problem: "characters" };
}
