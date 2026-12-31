import { BriefcaseIcon, MapPinIcon, UsersIcon } from "@heroicons/react/24/outline";
import type { LeadCompanyDto, LeadDetailsDto, SignalSource } from "@huglead/shared/dtos";
import { ActionHint, ButtonIcon, Heading } from "@huglead/ui";
import { companySizeLabel } from "../../lib/company-size";
import { OrganizationTile } from "../OrganizationTile";
import { ExpandableText } from "./ExpandableText";
import { IconFact } from "./IconFact";
import { LeadPanelSection } from "./LeadPanelSection";
import { SourceLogo } from "./SourceLogo";

interface CompanyLinkProps {
  href: string | null;
  label: string;
  source: SignalSource;
}

interface LeadCompanyProps {
  lead: Pick<LeadDetailsDto, "companyDetails">;
}

const DESCRIPTION_LINES = 2;

function CompanyLink({ href, label, source }: Readonly<CompanyLinkProps>) {
  return href === null ? null : (
    <ActionHint hint={label}>
      <ButtonIcon
        aria-label={label}
        href={href}
        rel="noopener noreferrer"
        size="base"
        target="_blank"
      >
        <span className="text-fg-soft">
          <SourceLogo size="md" source={source} />
        </span>
      </ButtonIcon>
    </ActionHint>
  );
}

function CompanyFacts({ company }: Readonly<{ company: LeadCompanyDto }>) {
  const { industry, location, size } = company;

  return industry === null && location === null && size === null ? null : (
    <dl className="mt-3 flex flex-col gap-2">
      {industry === null ? null : (
        <IconFact icon={BriefcaseIcon} label="Industry">
          {industry}
        </IconFact>
      )}
      {size === null ? null : (
        <IconFact icon={UsersIcon} label="Company size">
          {companySizeLabel(size)}
        </IconFact>
      )}
      {location === null ? null : (
        <IconFact icon={MapPinIcon} label="Company location">
          {location}
        </IconFact>
      )}
    </dl>
  );
}

export function LeadCompany({ lead: { companyDetails } }: Readonly<LeadCompanyProps>) {
  if (companyDetails === null) {
    return null;
  }

  const { description, linkedinUrl, logoUrl, name, website, xUrl } = companyDetails;

  return (
    <LeadPanelSection>
      <div className="flex items-start gap-2.5">
        <OrganizationTile className="text-chip" logoUrl={logoUrl} name={name} />
        <Heading
          className="min-w-0 flex-1 py-1 text-sm/5 font-semibold tracking-normal wrap-anywhere"
          level={3}
        >
          {name}
        </Heading>
        <div className="-my-0.5 -mr-1.5 flex shrink-0 items-center gap-0.5 empty:hidden">
          <CompanyLink href={website} label={`${name} website`} source="web" />
          <CompanyLink href={linkedinUrl} label={`${name} on LinkedIn`} source="linkedin" />
          <CompanyLink href={xUrl} label={`${name} on X`} source="x" />
        </div>
      </div>

      {description === null ? null : (
        <ExpandableText
          className="mt-2.5"
          lines={DESCRIPTION_LINES}
          name="description"
          text={description}
        />
      )}
      <CompanyFacts company={companyDetails} />
    </LeadPanelSection>
  );
}
