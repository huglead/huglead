import { notFound } from "next/navigation";
import type { ComponentType } from "react";
import { SocialAccountsPage } from "../../../../../components/organizations/accounts/SocialAccountsPage";
import { CampaignsPage } from "../../../../../components/organizations/campaigns/CampaignsPage";
import { DomainsPage } from "../../../../../components/organizations/domains/DomainsPage";
import { GoalsPage } from "../../../../../components/organizations/goals/GoalsPage";
import { MessagesPage } from "../../../../../components/organizations/messages/MessagesPage";
import { CompanyProfilePage } from "../../../../../components/organizations/profile/CompanyProfilePage";
import { SendingAccountsPage } from "../../../../../components/organizations/sending/SendingAccountsPage";
import { SequencePage } from "../../../../../components/organizations/sequence/SequencePage";
import { CompetitorsPage } from "../../../../../components/organizations/targeting/CompetitorsPage";
import { KeywordsPage } from "../../../../../components/organizations/targeting/KeywordsPage";
import { SignalsPage } from "../../../../../components/organizations/targeting/SignalsPage";
import { TargetingPage } from "../../../../../components/organizations/targeting/TargetingPage";

const SECTION_PAGES: ReadonlyMap<string, ComponentType> = new Map([
  ["accounts", SocialAccountsPage],
  ["campaigns", CampaignsPage],
  ["competitors", CompetitorsPage],
  ["domains", DomainsPage],
  ["goals", GoalsPage],
  ["keywords", KeywordsPage],
  ["messages", MessagesPage],
  ["profile", CompanyProfilePage],
  ["sending", SendingAccountsPage],
  ["sequence", SequencePage],
  ["signals", SignalsPage],
  ["targeting", TargetingPage],
]);

export default async function OrganizationSettingsSection({
  params,
}: PageProps<"/[organizationSlug]/settings/[section]">) {
  const { section } = await params;
  const SectionPage = SECTION_PAGES.get(section);

  if (SectionPage === undefined) {
    notFound();
  }

  return <SectionPage />;
}
