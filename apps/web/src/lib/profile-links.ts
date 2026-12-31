import type { LeadProfilesDto } from "@huglead/shared/dtos";
import { sourceNames } from "./lead-labels";

export type ProfileNetwork = keyof LeadProfilesDto;

export interface ProfileLink {
  label: string;
  network: ProfileNetwork;
  url: string;
}

const NETWORKS = ["linkedin", "x", "reddit"] as const satisfies readonly ProfileNetwork[];

export function profileLinksOf(profiles: LeadProfilesDto, leadName: string): ProfileLink[] {
  return NETWORKS.flatMap((network) => {
    const profile = profiles[network];

    return profile === null
      ? []
      : [{ label: `${leadName} on ${sourceNames[network]}`, network, url: profile.url }];
  });
}
