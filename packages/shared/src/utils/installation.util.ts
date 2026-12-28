const OWN_HOSTNAMES: ReadonlySet<string> = new Set(["huglead.com", "localhost"]);

export function isOwnInstallation(appUrl: string): boolean {
  return OWN_HOSTNAMES.has(new URL(appUrl).hostname);
}
