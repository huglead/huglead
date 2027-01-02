import { Text } from "react-email";
import { BaseEmailLayout } from "../BaseEmailLayout.js";
import { heading, paragraph, strong } from "../styles.js";

export { CDN_URL_TOKEN } from "../BaseEmailLayout.js";

export const LOGIN_EMAIL_TOKEN = "{{loginEmail}}";
export const ORGANIZATION_NAME_TOKEN = "{{organizationName}}";
export const WEBSITE_TOKEN = "{{website}}";

export const ANSWER_COMMAND = "bun run --cwd apps/api mailbox:support";

export function CompanyCheckRequest(): React.ReactElement {
  return (
    <BaseEmailLayout preview="A company waits for a check before it can buy a domain.">
      <Text style={heading}>Check {ORGANIZATION_NAME_TOKEN}</Text>

      <Text style={paragraph}>
        <strong style={strong}>{LOGIN_EMAIL_TOKEN}</strong> wants to buy a domain, but this login
        email isn&apos;t on the organization&apos;s website.
      </Text>

      <Text style={paragraph}>
        Website: <strong style={strong}>{WEBSITE_TOKEN}</strong>
      </Text>

      <Text style={paragraph}>If the company is theirs, let it pass with this command:</Text>

      <Text style={paragraph}>
        <strong style={strong}>{ANSWER_COMMAND}</strong>
      </Text>
    </BaseEmailLayout>
  );
}

export default CompanyCheckRequest;
