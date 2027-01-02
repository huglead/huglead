import { readDomainName } from "@huglead/shared/utils";
import { websiteKey } from "../preview/limit-keys.js";
import { canBuyDomain } from "../vendors/inboxkit.js";

const SUGGESTIONS = 3;

function nameForms(site: string): string[] {
  const website = websiteKey(`https://${site}`);

  if (website === null || website.startsWith("xn--")) {
    return [];
  }

  const label = website.slice(0, website.indexOf("."));
  const forms = [
    `get${label}`,
    `use${label}`,
    `${label}mail`,
    `hello${label}`,
    `try${label}`,
    `${label}app`,
  ];

  return forms.flatMap((form) => {
    const { name } = readDomainName(form);
    return name === null ? [] : [name];
  });
}

export async function suggestDomains(site: string, besides: string | undefined): Promise<string[]> {
  const names = nameForms(site).filter((name) => name !== besides);
  const suggested: string[] = [];

  while (names.length > 0 && suggested.length < SUGGESTIONS) {
    const asked = names.splice(0, SUGGESTIONS - suggested.length);
    const answers = await Promise.all(asked.map(canBuyDomain));
    suggested.push(...asked.filter((_, index) => answers[index]));
  }

  return suggested;
}
