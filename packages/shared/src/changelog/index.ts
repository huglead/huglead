import { launchStage, type LaunchStage } from "@huglead/storage-values";
import { initialReleaseEntry } from "./2026-12-22-initial-release.js";
import { restyleAndLogoEntry } from "./2026-12-23-restyle-and-logo.js";
import { fixFirstLeadYieldEntry } from "./2026-12-24-fix-first-lead-yield.js";
import { launchCheckEntry } from "./2026-12-24-launch-check.js";
import { landingFirstLightEntry } from "./2026-12-25-landing-first-light.js";
import { leadsPageEntry } from "./2026-12-25-leads-page.js";
import { messageStyleEntry } from "./2026-12-25-message-style.js";
import { moveMcpSubdomainEntry } from "./2026-12-25-move-mcp-subdomain.js";
import { onboardingLeadPreviewEntry } from "./2026-12-25-onboarding-lead-preview.js";
import { onboardingImprovementsEntry } from "./2026-12-26-onboarding-improvements.js";
import { darkThemeEntry } from "./2026-12-27-dark-theme.js";
import { leadsPageUpgradeEntry } from "./2026-12-27-leads-page-upgrade.js";
import { settingsUxFeedbackEntry } from "./2026-12-27-settings-ux-feedback.js";
import { campaignsEntry } from "./2026-12-28-campaigns.js";
import { cheaperContactSearchEntry } from "./2026-12-28-cheaper-contact-search.js";
import { freeBetaEntry } from "./2026-12-28-free-beta.js";
import { livingAlpineSunriseEntry } from "./2026-12-28-living-alpine-sunrise.js";
import { campaignMenuEntry } from "./2026-12-29-campaign-menu.js";
import { connectedAppsEntry } from "./2026-12-29-connected-apps.js";
import { docsLinksEntry } from "./2026-12-29-docs-links.js";
import { competitorEmployeesEntry } from "./2026-12-30-competitor-employees.js";
import { clearerLeadPanelEntry } from "./2026-12-31-clearer-lead-panel.js";
import { competitorAudiencesEntry } from "./2026-12-31-competitor-audiences.js";
import { competitorLogosEntry } from "./2026-12-31-competitor-logos.js";
import { releaseSocialPostsEntry } from "./2026-12-31-release-social-posts.js";
import { throwawayRedditAccountsEntry } from "./2027-01-02-throwaway-reddit-accounts.js";

export interface ChangelogItem {
  id: string;
  title: string;
  description: string;
  version: string;
  date: string;
  body: string;
  stage?: LaunchStage;
}

export interface ChangelogCard {
  date: string;
  id: string;
  title: string;
  description: string;
}

const MAX_CHANGELOG_CARDS = 3;

export function compareChangelogItemsDesc(a: ChangelogItem, b: ChangelogItem): number {
  return (
    b.date.localeCompare(a.date) || b.version.localeCompare(a.version, "en", { numeric: true })
  );
}

export const changelogItems: ChangelogItem[] = [
  initialReleaseEntry,
  restyleAndLogoEntry,
  launchCheckEntry,
  fixFirstLeadYieldEntry,
  leadsPageEntry,
  onboardingLeadPreviewEntry,
  landingFirstLightEntry,
  messageStyleEntry,
  moveMcpSubdomainEntry,
  onboardingImprovementsEntry,
  leadsPageUpgradeEntry,
  settingsUxFeedbackEntry,
  darkThemeEntry,
  freeBetaEntry,
  cheaperContactSearchEntry,
  campaignsEntry,
  livingAlpineSunriseEntry,
  campaignMenuEntry,
  connectedAppsEntry,
  docsLinksEntry,
  competitorEmployeesEntry,
  competitorAudiencesEntry,
  competitorLogosEntry,
  clearerLeadPanelEntry,
  releaseSocialPostsEntry,
  throwawayRedditAccountsEntry,
].sort(compareChangelogItemsDesc);

const [latestRelease = initialReleaseEntry] = changelogItems;

export const productVersion = latestRelease.version;

export const shownChangelogItems: ChangelogItem[] = changelogItems.filter(
  ({ stage }) => stage === undefined || stage === launchStage,
);

export const changelogCards: ChangelogCard[] = shownChangelogItems
  .slice(0, MAX_CHANGELOG_CARDS)
  .map(({ date, description, id, title }) => ({ date, id, title, description }));
