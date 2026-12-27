import type { LeadProfilesDto } from "@huglead/shared/dtos";
import { sourceNames } from "./lead-labels";

export type ProfileNetwork = keyof LeadProfilesDto;

export interface ProfileLink {
  /** What a screen reader hears, where others see the network's icon and the username. */
  description: string;
  label: string;
  network: ProfileNetwork;
  url: string;
}

const NETWORKS = ["linkedin", "x", "reddit"] as const satisfies readonly ProfileNetwork[];

const usernamePrefixes: Record<ProfileNetwork, string> = { linkedin: "", reddit: "u/", x: "@" };

/** A username that is all we know of a person stands above as their name already. */
export function profileLinksOf(profiles: LeadProfilesDto, leadName: string): ProfileLink[] {
  return NETWORKS.flatMap((network) => {
    const profile = profiles[network];

    if (profile === null) {
      return [];
    }

    const { url, username } = profile;
    const name = sourceNames[network];

    if (username === null || username.toLowerCase() === leadName.toLowerCase()) {
      const label = `${name} profile`;
      return [{ description: label, label, network, url }];
    }

    const label = `${usernamePrefixes[network]}${username}`;
    return [{ description: `${name}: ${label}`, label, network, url }];
  });
}
