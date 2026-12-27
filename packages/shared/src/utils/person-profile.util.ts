import { linkedinProfileUrl, xHandle } from "./own-account.util.js";

export interface PersonProfile {
  network: "linkedin" | "x";
  url: string;
}

const USERNAME = /^[\p{L}\p{M}\p{N}_-]{3,100}$/u;
const NAME_IN_ADDRESS = /^[^\s/?#<>"'@:.,]{3,100}$/u;

function decodedNameIn(url: string): string {
  const name = url.slice(url.lastIndexOf("/") + 1);

  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Reads a person's LinkedIn page from its address or from the name at its end. */
export function linkedinPersonUrl(text: string): string | null {
  const typed = text.trim();
  const url = linkedinProfileUrl(USERNAME.test(typed) ? `linkedin.com/in/${typed}` : typed);

  return url !== null && NAME_IN_ADDRESS.test(decodedNameIn(url)) ? url : null;
}

export function xPersonUrl(text: string): string | null {
  const handle = xHandle(text);
  return handle === null ? null : `https://x.com/${handle.toLowerCase()}`;
}

/** Only reads whole addresses, because a bare name could be from either network. */
export function personProfileAt(address: string): PersonProfile | null {
  if (!address.includes("/")) {
    return null;
  }

  const linkedinUrl = linkedinPersonUrl(address);

  if (linkedinUrl !== null) {
    return { network: "linkedin", url: linkedinUrl };
  }

  const xUrl = xPersonUrl(address);
  return xUrl === null ? null : { network: "x", url: xUrl };
}
