import { isPrivateIpv4, parseIpv4Octets } from "@huglead/shared/utils";
import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type AssertPublicUrlResult = { ok: true; url: URL } | { ok: false; reason: string };

export type AssertPublicUrlFailureKind = "blocked" | "unresolved";

export type AssertPublicUrlWithDnsResult =
  | { ok: true; url: URL; addresses: readonly LookupAddress[] }
  | { ok: false; kind: AssertPublicUrlFailureKind; reason: string };

const BLOCKED_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "metadata.google.internal"]);
const BLOCKED_HOSTNAME_SUFFIXES: readonly string[] = [".local", ".internal"];

export function assertPublicUrl(rawUrl: string): AssertPublicUrlResult {
  let url: URL;

  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "the URL is not parseable" };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: `scheme "${url.protocol.replace(/:$/, "")}" is not allowed` };
  }

  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "the URL must not carry embedded credentials" };
  }

  if (url.protocol === "http:") {
    url.protocol = "https:";
  }

  url.hostname = url.hostname.replace(/(?<!\.)\.+$/, "");

  const hostname = decodeHostname(url.hostname);
  const ipKind = isIP(hostname);

  if (ipKind === 4) {
    if (isPrivateIpv4(hostname)) {
      return { ok: false, reason: `host ${hostname} is a private/reserved address` };
    }

    return { ok: true, url };
  }

  if (ipKind === 6) {
    if (isPrivateIpv6(hostname)) {
      return { ok: false, reason: `host ${hostname} is a private/reserved address` };
    }

    return { ok: true, url };
  }

  const lower = hostname.toLowerCase();

  if (BLOCKED_HOSTNAMES.has(lower)) {
    return { ok: false, reason: `host ${lower} is not allowed` };
  }

  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return { ok: false, reason: `host ${lower} resolves to a private network` };
    }
  }

  return { ok: true, url };
}

export async function assertPublicUrlWithDns(
  rawUrl: string,
): Promise<AssertPublicUrlWithDnsResult> {
  const validated = assertPublicUrl(rawUrl);

  if (!validated.ok) {
    return { ok: false, kind: "blocked", reason: validated.reason };
  }

  const hostname = decodeHostname(validated.url.hostname);

  if (isIP(hostname) !== 0) {
    return { ok: true, url: validated.url, addresses: [] };
  }

  let addresses: LookupAddress[];

  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    return { ok: false, kind: "unresolved", reason: `host ${hostname} could not be resolved` };
  }

  if (addresses.length === 0) {
    return { ok: false, kind: "unresolved", reason: `host ${hostname} could not be resolved` };
  }

  for (const entry of addresses) {
    const isPrivate =
      entry.family === 6 ? isPrivateIpv6(entry.address) : isPrivateIpv4(entry.address);

    if (isPrivate) {
      return {
        ok: false,
        kind: "blocked",
        reason: `host ${hostname} resolves to the private/reserved address ${entry.address}`,
      };
    }
  }

  return { ok: true, url: validated.url, addresses };
}

function decodeHostname(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }

  return hostname;
}

const IPV6_GROUP_PATTERN = /^[0-9a-f]{1,4}$/;
const IPV6_GROUP_COUNT = 8;
const IPV6_LOW_RESERVED_PREFIX: readonly number[] = [0, 0, 0, 0, 0];
const IPV6_NAT64_PREFIX: readonly number[] = [0x0064, 0xff9b, 0, 0, 0, 0];

function parseIpv6Part(part: string): number[] | null {
  if (IPV6_GROUP_PATTERN.test(part)) {
    return [parseInt(part, 16)];
  }

  const octets = parseIpv4Octets(part);

  if (octets === null) {
    return null;
  }

  const [a, b, c, d] = octets;
  return [a * 256 + b, c * 256 + d];
}

function expandIpv6Segment(segment: string): number[] | null {
  if (segment === "") {
    return [];
  }

  const groups: number[] = [];

  for (const part of segment.split(":")) {
    const parsed = parseIpv6Part(part);

    if (parsed === null) {
      return null;
    }

    groups.push(...parsed);
  }

  return groups;
}

function parseIpv6Groups(ip: string): readonly number[] | null {
  const lower = ip.toLowerCase();
  const gapIndex = lower.indexOf("::");

  if (gapIndex !== lower.lastIndexOf("::")) {
    return null;
  }

  const compressed = gapIndex !== -1;
  const head = expandIpv6Segment(compressed ? lower.slice(0, gapIndex) : lower);
  const tail = expandIpv6Segment(compressed ? lower.slice(gapIndex + 2) : "");

  if (head === null || tail === null) {
    return null;
  }

  const missing = IPV6_GROUP_COUNT - head.length - tail.length;

  if (compressed ? missing < 1 : missing !== 0) {
    return null;
  }

  return [...head, ...Array.from({ length: missing }, () => 0), ...tail];
}

function matchesIpv6Prefix(groups: readonly number[], prefix: readonly number[]): boolean {
  return prefix.every((group, index) => groups[index] === group);
}

export function isPrivateIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  const first = groups?.[0];

  if (groups === null || first === undefined) {
    return true;
  }

  if (matchesIpv6Prefix(groups, IPV6_LOW_RESERVED_PREFIX)) {
    return true;
  }

  if (matchesIpv6Prefix(groups, IPV6_NAT64_PREFIX)) {
    return true;
  }

  if (first >= 0xfc00 && first <= 0xfdff) {
    return true;
  }

  if (first >= 0xfe80 && first <= 0xfebf) {
    return true;
  }

  return false;
}
