import { nameList } from "./name-list";

export function isNotFoundOnX(xHandle: string | null, notFound: readonly string[]): boolean {
  return xHandle !== null && notFound.includes(xHandle.toLowerCase());
}

export function xAccountsNotFoundText(handles: readonly string[]): string {
  const names = nameList.format(handles.map((handle) => `@${handle}`));
  const whom = handles.length === 1 ? "it" : "them";

  return `We couldn't find ${names} on X, so we can't see who follows ${whom}.`;
}
