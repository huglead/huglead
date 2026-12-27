import { MapPinIcon } from "@heroicons/react/24/outline";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { profileLinksOf } from "../../lib/profile-links";
import { IconFact } from "./IconFact";
import { LeadPanelSection } from "./LeadPanelSection";
import { ProfileLink } from "./ProfileLink";

interface LeadFactsProps {
  lead: Pick<LeadDetailsDto, "location" | "name" | "profiles">;
}

export function LeadFacts({ lead: { location, name, profiles } }: Readonly<LeadFactsProps>) {
  const links = profileLinksOf(profiles, name);

  if (links.length === 0 && location === null) {
    return null;
  }

  return (
    <LeadPanelSection title="About">
      <div className="flex flex-col gap-2">
        {links.map((link) => (
          <ProfileLink key={link.network} {...link} />
        ))}
        {location === null ? null : (
          <dl>
            <IconFact icon={MapPinIcon} label="Location">
              {location}
            </IconFact>
          </dl>
        )}
      </div>
    </LeadPanelSection>
  );
}
