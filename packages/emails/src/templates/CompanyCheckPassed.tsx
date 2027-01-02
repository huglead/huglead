import { Text } from "react-email";
import { BaseEmailLayout } from "../BaseEmailLayout.js";
import { EmailButton } from "../EmailButton.js";
import { heading, paragraph, strong } from "../styles.js";

export { CDN_URL_TOKEN } from "../BaseEmailLayout.js";

export const DOMAINS_URL_TOKEN = "{{domainsUrl}}";
export const ORGANIZATION_NAME_TOKEN = "{{organizationName}}";

export function CompanyCheckPassed(): React.ReactElement {
  return (
    <BaseEmailLayout preview="We've checked your company.">
      <Text style={heading}>You can buy your domain now</Text>

      <Text style={paragraph}>
        We&apos;ve checked <strong style={strong}>{ORGANIZATION_NAME_TOKEN}</strong>. Pick the
        domain your emails go out from.
      </Text>

      <EmailButton href={DOMAINS_URL_TOKEN} label="Open Domains" />
    </BaseEmailLayout>
  );
}

export default CompanyCheckPassed;
