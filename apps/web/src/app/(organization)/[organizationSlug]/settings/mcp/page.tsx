import { Heading } from "@huglead/ui";
import { SectionPanel } from "../../../../../components/account/SectionPanel";
import { ConnectCard } from "../../../../../components/connect/ConnectCard";
import { ConnectedAppsSection } from "../../../../../components/connect/ConnectedAppsSection";
import { OrganizationPrompt } from "../../../../../components/connect/OrganizationPrompt";
import { AppPage } from "../../../../../components/shell/AppPage";

export default function OrganizationMcp() {
  return (
    <AppPage capped title="MCP">
      <SectionPanel>
        <ConnectedAppsSection />
      </SectionPanel>

      <Heading className="mt-7 mb-3 text-lead/6" level={2}>
        Connect an app
      </Heading>
      <ConnectCard prompt={<OrganizationPrompt />} />
    </AppPage>
  );
}
