import { Heading } from "@huglead/ui";
import { ConnectCard } from "../../../../../components/connect/ConnectCard";
import { OrganizationPrompt } from "../../../../../components/connect/OrganizationPrompt";
import { AppPage } from "../../../../../components/shell/AppPage";

export default function OrganizationMcp() {
  return (
    <AppPage capped title="MCP">
      <Heading className="mb-3 text-lead/6" level={2}>
        Connect an app
      </Heading>
      <ConnectCard prompt={<OrganizationPrompt />} />
    </AppPage>
  );
}
