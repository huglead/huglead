import { env } from "../../env.js";

export function publicImagePrefix(): string {
  return `${env.CDN_URL.replace(/\/+$/, "")}/`;
}

export function publicImageUrl(key: string): string {
  return `${publicImagePrefix()}${key}`;
}
