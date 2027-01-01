import { authQueryParams, routes } from "../constants/route.constant.js";
import { websiteAddress } from "./website-address.util.js";

const RETURN_PATH_MAX_LENGTH = 2048;

const PROBE_ORIGIN = "https://return-path.invalid";
const CONTROL_CHARACTER = /\p{Cc}/u;

export function safeReturnPath(value: string | null | undefined): string | null {
  if (
    value === null ||
    value === undefined ||
    value.length > RETURN_PATH_MAX_LENGTH ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    CONTROL_CHARACTER.test(value) ||
    !URL.canParse(value, PROBE_ORIGIN)
  ) {
    return null;
  }

  const url = new URL(value, PROBE_ORIGIN);
  const path = `${url.pathname}${url.search}${url.hash}`;

  return url.origin === PROBE_ORIGIN && !path.startsWith("//") ? path : null;
}

export function postSignInPath(returnPath: string | null | undefined): string {
  return safeReturnPath(returnPath) ?? routes.dashboard;
}

export function withReturnPath(path: string, returnPath: string | null | undefined): string {
  const safe = safeReturnPath(returnPath);

  if (safe === null) {
    return path;
  }

  const query = new URLSearchParams({ [authQueryParams.RETURN_PATH]: safe }).toString();
  return `${path}${path.includes("?") ? "&" : "?"}${query}`;
}

export function returnPathFromQuery(query: Pick<URLSearchParams, "get">): string | null {
  const next = safeReturnPath(query.get(authQueryParams.RETURN_PATH));

  if (next !== null) {
    return next;
  }

  const website = websiteAddress(query.get(authQueryParams.WEBSITE));

  if (website === null) {
    return null;
  }

  const carried = new URLSearchParams({ [authQueryParams.WEBSITE]: website }).toString();
  return safeReturnPath(`${routes.onboarding}?${carried}`);
}

export function websiteInReturnPath(returnPath: string | null): string | null {
  const safe = safeReturnPath(returnPath);

  if (safe === null) {
    return null;
  }

  const { pathname, searchParams } = new URL(safe, PROBE_ORIGIN);
  return pathname === routes.onboarding
    ? websiteAddress(searchParams.get(authQueryParams.WEBSITE))
    : null;
}
