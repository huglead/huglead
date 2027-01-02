import { keepBlocks, replaceTokens, type Replacement } from "./blocks.js";
import {
  changeEmailConfirmationHtml,
  changeEmailConfirmationText,
} from "./generated/change-email-confirmation.js";
import {
  changeEmailVerificationHtml,
  changeEmailVerificationText,
} from "./generated/change-email-verification.js";
import {
  companyCheckPassedHtml,
  companyCheckPassedText,
} from "./generated/company-check-passed.js";
import {
  companyCheckRequestHtml,
  companyCheckRequestText,
} from "./generated/company-check-request.js";
import { emailChangedHtml, emailChangedText } from "./generated/email-changed.js";
import { emailVerificationHtml, emailVerificationText } from "./generated/email-verification.js";
import { magicLinkHtml, magicLinkText } from "./generated/magic-link.js";
import { newLeadsHtml, newLeadsText } from "./generated/new-leads.js";
import { organizationInviteHtml, organizationInviteText } from "./generated/organization-invite.js";
import { passwordChangedHtml, passwordChangedText } from "./generated/password-changed.js";
import { passwordResetHtml, passwordResetText } from "./generated/password-reset.js";

const TOKENS = {
  acceptUrl: "{{acceptUrl}}",
  appHost: "{{appHost}}",
  appUrl: "{{appUrl}}",
  approveUrl: "{{approveUrl}}",
  cdnUrl: "{{cdnUrl}}",
  domainsUrl: "{{domainsUrl}}",
  inviterName: "{{inviterName}}",
  leadsUrl: "{{leadsUrl}}",
  loginEmail: "{{loginEmail}}",
  loginUrl: "{{loginUrl}}",
  moreCount: "{{moreCount}}",
  newEmail: "{{newEmail}}",
  newLeads: "{{newLeads}}",
  resetUrl: "{{resetUrl}}",
  role: "{{role}}",
  supportEmail: "{{supportEmail}}",
  organizationName: "{{organizationName}}",
  unsubscribeUrl: "{{unsubscribeUrl}}",
  verifyUrl: "{{verifyUrl}}",
  website: "{{website}}",
} as const;

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

interface LayoutParams {
  appUrl: string;
  cdnUrl: string;
}

function layoutReplacements({ appUrl, cdnUrl }: LayoutParams): Replacement[] {
  return [
    [TOKENS.appHost, new URL(appUrl).host],
    [TOKENS.appUrl, appUrl],
    [TOKENS.cdnUrl, cdnUrl],
  ];
}

export const changeEmailConfirmationSubject = "Approve your Huglead email change";

export interface RenderChangeEmailConfirmationParams {
  appUrl: string;
  approveUrl: string;
  cdnUrl: string;
  newEmail: string;
}

export function renderChangeEmailConfirmationEmail(
  params: RenderChangeEmailConfirmationParams,
): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.approveUrl, params.approveUrl],
  ];

  return {
    subject: changeEmailConfirmationSubject,
    html: replaceTokens(changeEmailConfirmationHtml, [
      ...replacements,
      [TOKENS.newEmail, escapeHtml(params.newEmail)],
    ]),
    text: replaceTokens(changeEmailConfirmationText, [
      ...replacements,
      [TOKENS.newEmail, params.newEmail],
    ]),
  };
}

export const emailChangedSubject = "Your Huglead email was changed";

export interface RenderEmailChangedParams {
  appUrl: string;
  cdnUrl: string;
  newEmail: string;
  supportEmail: string;
}

export function renderEmailChangedEmail(params: RenderEmailChangedParams): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.supportEmail, params.supportEmail],
  ];

  return {
    subject: emailChangedSubject,
    html: replaceTokens(emailChangedHtml, [
      ...replacements,
      [TOKENS.newEmail, escapeHtml(params.newEmail)],
    ]),
    text: replaceTokens(emailChangedText, [...replacements, [TOKENS.newEmail, params.newEmail]]),
  };
}

export const changeEmailVerificationSubject = "Confirm your new email for Huglead";

export interface RenderChangeEmailVerificationParams {
  appUrl: string;
  cdnUrl: string;
  verifyUrl: string;
}

export function renderChangeEmailVerificationEmail(
  params: RenderChangeEmailVerificationParams,
): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.verifyUrl, params.verifyUrl],
  ];

  return {
    subject: changeEmailVerificationSubject,
    html: replaceTokens(changeEmailVerificationHtml, replacements),
    text: replaceTokens(changeEmailVerificationText, replacements),
  };
}

export const passwordChangedSubject = "Your password was changed";

export interface RenderPasswordChangedParams {
  appUrl: string;
  cdnUrl: string;
  supportEmail: string;
}

export function renderPasswordChangedEmail(params: RenderPasswordChangedParams): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.supportEmail, params.supportEmail],
  ];

  return {
    subject: passwordChangedSubject,
    html: replaceTokens(passwordChangedHtml, replacements),
    text: replaceTokens(passwordChangedText, replacements),
  };
}

export const magicLinkSubject = "Your Huglead login link";

export interface RenderMagicLinkParams {
  appUrl: string;
  cdnUrl: string;
  loginUrl: string;
}

export function renderMagicLinkEmail(params: RenderMagicLinkParams): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.loginUrl, params.loginUrl],
  ];

  return {
    subject: magicLinkSubject,
    html: replaceTokens(magicLinkHtml, replacements),
    text: replaceTokens(magicLinkText, replacements),
  };
}

export const emailVerificationSubject = "Confirm your email for Huglead";

export interface RenderEmailVerificationParams {
  appUrl: string;
  cdnUrl: string;
  verifyUrl: string;
}

export function renderEmailVerificationEmail(params: RenderEmailVerificationParams): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.verifyUrl, params.verifyUrl],
  ];

  return {
    subject: emailVerificationSubject,
    html: replaceTokens(emailVerificationHtml, replacements),
    text: replaceTokens(emailVerificationText, replacements),
  };
}

export const passwordResetSubject = "Reset your Huglead password";

export interface RenderPasswordResetParams {
  appUrl: string;
  cdnUrl: string;
  resetUrl: string;
}

export function renderPasswordResetEmail(params: RenderPasswordResetParams): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.resetUrl, params.resetUrl],
  ];

  return {
    subject: passwordResetSubject,
    html: replaceTokens(passwordResetHtml, replacements),
    text: replaceTokens(passwordResetText, replacements),
  };
}

export interface RenderOrganizationInviteParams {
  appUrl: string;
  cdnUrl: string;
  acceptUrl: string;
  organizationName: string;
  inviterName: string;
  role: string;
}

export function renderOrganizationInviteEmail(
  params: RenderOrganizationInviteParams,
): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.acceptUrl, params.acceptUrl],
    [TOKENS.role, params.role],
  ];

  return {
    subject: `You've been invited to ${params.organizationName} on Huglead`,
    html: replaceTokens(organizationInviteHtml, [
      ...replacements,
      [TOKENS.organizationName, escapeHtml(params.organizationName)],
      [TOKENS.inviterName, escapeHtml(params.inviterName)],
    ]),
    text: replaceTokens(organizationInviteText, [
      ...replacements,
      [TOKENS.organizationName, params.organizationName],
      [TOKENS.inviterName, params.inviterName],
    ]),
  };
}

export interface NewLead {
  name: string;
  source: string;
  url: string | null;
  whyNow: string | null;
}

export interface RenderNewLeadsParams {
  appUrl: string;
  cdnUrl: string;
  count: number;
  leads: readonly NewLead[];
  leadsUrl: string;
  organizationName: string;
  unsubscribeUrl: string;
}

const LEAD_SLOTS = 3;
const LINE_BREAKS_AND_CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const EXTRA_BLANK_LINES = /\n{3,}/g;

function onOneLine(value: string): string {
  return value.replace(LINE_BREAKS_AND_CONTROLS, " ");
}

function leadBlocks({ url, whyNow }: NewLead, index: number): string[] {
  const slot = String(index + 1);

  return [
    `lead${slot}`,
    ...(whyNow === null ? [] : [`whyNow${slot}`]),
    ...(url === null ? [] : [`link${slot}`]),
  ];
}

function leadReplacements(
  { name, source, url, whyNow }: NewLead,
  index: number,
  show: (value: string) => string,
): Replacement[] {
  const slot = String(index + 1);

  return [
    [`{{name${slot}}}`, show(name)],
    [`{{source${slot}}}`, source],
    [`{{url${slot}}}`, show(url ?? "")],
    [`{{whyNow${slot}}}`, show(whyNow ?? "")],
  ];
}

export function renderNewLeadsEmail(params: RenderNewLeadsParams): RenderedEmail {
  const leads = params.leads.slice(0, LEAD_SLOTS);
  const moreCount = params.count - leads.length;
  const newLeads = params.count === 1 ? "1 new lead" : `${String(params.count)} new leads`;
  const blocks = new Set([...leads.flatMap(leadBlocks), ...(moreCount > 0 ? ["more"] : [])]);
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.leadsUrl, params.leadsUrl],
    [TOKENS.moreCount, String(moreCount)],
    [TOKENS.newLeads, newLeads],
    [TOKENS.unsubscribeUrl, params.unsubscribeUrl],
  ];
  const showInHtml = (value: string): string => escapeHtml(onOneLine(value));

  return {
    subject: `${newLeads} for ${onOneLine(params.organizationName)}`,
    html: replaceTokens(keepBlocks(newLeadsHtml, blocks), [
      ...replacements,
      [TOKENS.organizationName, showInHtml(params.organizationName)],
      ...leads.flatMap((lead, index) => leadReplacements(lead, index, showInHtml)),
    ]),
    text: replaceTokens(keepBlocks(newLeadsText, blocks).replace(EXTRA_BLANK_LINES, "\n\n"), [
      ...replacements,
      [TOKENS.organizationName, onOneLine(params.organizationName)],
      ...leads.flatMap((lead, index) => leadReplacements(lead, index, onOneLine)),
    ]),
  };
}

export interface RenderCompanyCheckRequestParams {
  appUrl: string;
  cdnUrl: string;
  loginEmail: string;
  organizationName: string;
  website: string;
}

export function renderCompanyCheckRequestEmail(
  params: RenderCompanyCheckRequestParams,
): RenderedEmail {
  const { loginEmail, organizationName, website } = params;
  const fillWith = (show: (value: string) => string): Replacement[] => [
    ...layoutReplacements(params),
    [TOKENS.loginEmail, show(loginEmail)],
    [TOKENS.organizationName, show(organizationName)],
    [TOKENS.website, show(website)],
  ];

  return {
    subject: `Check ${onOneLine(organizationName)} before it buys a domain`,
    html: replaceTokens(
      companyCheckRequestHtml,
      fillWith((value) => escapeHtml(onOneLine(value))),
    ),
    text: replaceTokens(companyCheckRequestText, fillWith(onOneLine)),
  };
}

export const companyCheckPassedSubject = "You can buy your domain now";

export interface RenderCompanyCheckPassedParams {
  appUrl: string;
  cdnUrl: string;
  domainsUrl: string;
  organizationName: string;
}

export function renderCompanyCheckPassedEmail(
  params: RenderCompanyCheckPassedParams,
): RenderedEmail {
  const replacements: readonly Replacement[] = [
    ...layoutReplacements(params),
    [TOKENS.domainsUrl, params.domainsUrl],
  ];

  return {
    subject: companyCheckPassedSubject,
    html: replaceTokens(companyCheckPassedHtml, [
      ...replacements,
      [TOKENS.organizationName, escapeHtml(params.organizationName)],
    ]),
    text: replaceTokens(companyCheckPassedText, [
      ...replacements,
      [TOKENS.organizationName, params.organizationName],
    ]),
  };
}
