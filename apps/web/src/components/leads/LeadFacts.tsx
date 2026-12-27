import { MapPinIcon } from "@heroicons/react/24/outline";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import type { ContactField } from "../../lib/lead-contact";
import { sourceNames } from "../../lib/lead-labels";
import { type ProfileLink as Profile, profileLinksOf } from "../../lib/profile-links";
import { EditableLine } from "./EditableLine";
import { IconFact } from "./IconFact";
import { LeadPanelSection } from "./LeadPanelSection";
import { ProfileLink } from "./ProfileLink";
import { signalSourceIcons } from "./signal-source-icons";

interface LeadFactsProps {
  lead: LeadDetailsDto;
  organizationId: string;
}

interface AddProfileProps {
  network: "linkedin" | "x";
}

const TYPED_PROFILES = [
  { field: "linkedinUrl", network: "linkedin" },
  { field: "xUrl", network: "x" },
] as const satisfies ReadonlyArray<AddProfileProps & { field: ContactField }>;

function AddProfile({ network }: Readonly<AddProfileProps>) {
  const Icon = signalSourceIcons[network];

  return (
    <>
      <span className="flex text-fg">
        <Icon className="size-4" />
      </span>
      Add {sourceNames[network]}
    </>
  );
}

export function LeadFacts({ lead, organizationId }: Readonly<LeadFactsProps>) {
  const { contact, location, name, profiles } = lead;
  const links = new Map<Profile["network"], Profile>(
    profileLinksOf(profiles, name).map((link) => [link.network, link]),
  );
  const reddit = links.get("reddit");

  if (contact.isCompanyOnly && links.size === 0 && location === null) {
    return null;
  }

  return (
    <LeadPanelSection title="About">
      <div className="flex flex-col gap-2">
        {TYPED_PROFILES.map(({ field, network }) => {
          const link = links.get(network);

          return (
            <EditableLine
              add={link === undefined ? <AddProfile network={network} /> : undefined}
              field={field}
              key={field}
              lead={lead}
              organizationId={organizationId}
            >
              {link === undefined ? null : <ProfileLink {...link} />}
            </EditableLine>
          );
        })}
        {reddit === undefined ? null : <ProfileLink {...reddit} />}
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
