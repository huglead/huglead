import { returnPathFromQuery } from "@huglead/shared/utils";

export function currentReturnPath(): string | null {
  return returnPathFromQuery(new URLSearchParams(window.location.search));
}
