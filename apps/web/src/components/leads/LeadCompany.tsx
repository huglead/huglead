import {
  BriefcaseIcon,
  BuildingOffice2Icon,
  GlobeAltIcon,
  MapPinIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import type { LeadCompanyDto, LeadDetailsDto } from "@huglead/shared/dtos";
import { ActionHint, ButtonIcon, cn, Heading, LinkedInLogo, Text, XLogo } from "@huglead/ui";
import type { ComponentType, ReactNode } from "react";
import { companySizeLabel } from "../../lib/company-size";
import { leadPosition } from "../../lib/lead-position";
import { OrganizationTile } from "../OrganizationTile";
import { EditableLine } from "./EditableLine";
import { ExpandableText } from "./ExpandableText";
import { IconFact } from "./IconFact";
import { LeadPanelSection } from "./LeadPanelSection";

interface CompanyLinkProps {
  href: string | null;
  icon: ComponentType<{ className?: string }>;
  label: string;
}

interface LeadCompanyProps {
  lead: LeadDetailsDto;
  organizationId: string;
}

interface CompanyLineProps extends LeadCompanyProps {
  children: ReactNode;
}

function CompanyLink({ href, icon: Icon, label }: Readonly<CompanyLinkProps>) {
  return href === null ? null : (
    <ActionHint hint={label}>
      <ButtonIcon aria-label={label} href={href} rel="noopener noreferrer" target="_blank">
        <Icon className="size-4" />
      </ButtonIcon>
    </ActionHint>
  );
}

/** Only a company that Huglead did not find itself can be typed. */
function CompanyLine({ children, lead, organizationId }: Readonly<CompanyLineProps>) {
  return lead.contact.canTypeCompany ? (
    <EditableLine
      className="items-center"
      field="company"
      lead={lead}
      organizationId={organizationId}
    >
      {children}
    </EditableLine>
  ) : (
    children
  );
}

function NoCompany(props: Readonly<LeadCompanyProps>) {
  return (
    <LeadPanelSection>
      <CompanyLine {...props}>
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              "grid size-6 shrink-0 place-items-center rounded-[28%] bg-bg-chip text-fg-muted",
            )}
          >
            <BuildingOffice2Icon className="size-3.5" />
          </span>
          <Text className="text-fg-muted">No company found</Text>
        </div>
      </CompanyLine>
    </LeadPanelSection>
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

/** Without a position either, the header already says that both are missing. */
export function LeadCompany({ lead, organizationId }: Readonly<LeadCompanyProps>) {
  const { companyDetails } = lead;

  if (companyDetails === null) {
    return leadPosition(lead) === null ? null : (
      <NoCompany lead={lead} organizationId={organizationId} />
    );
  }

  const { description, linkedinUrl, logoUrl, name, website, xUrl } = companyDetails;

  return (
    <LeadPanelSection>
      <CompanyLine lead={lead} organizationId={organizationId}>
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <OrganizationTile className="size-6 text-chip" logoUrl={logoUrl} name={name} />
          <Heading
            className="min-w-0 flex-1 py-0.5 text-sm/5 font-semibold tracking-normal wrap-anywhere"
            level={3}
          >
            {name}
          </Heading>
          <div className="-my-0.5 -mr-1.5 flex shrink-0 items-center gap-0.5 empty:hidden">
            <CompanyLink href={website} icon={GlobeAltIcon} label={`${name} website`} />
            <CompanyLink href={linkedinUrl} icon={LinkedInLogo} label={`${name} on LinkedIn`} />
            <CompanyLink href={xUrl} icon={XLogo} label={`${name} on X`} />
          </div>
        </div>
      </CompanyLine>

      {description === null ? null : (
        <ExpandableText className="mt-2" lines={2} text={description} toggle="See" />
      )}
      <CompanyFacts company={companyDetails} />
    </LeadPanelSection>
  );
}
