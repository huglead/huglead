import { routes } from "@huglead/shared/constants";
import { MENU_ASSISTANTS, OTHER_AGENT_PROMPT } from "../../content/connect-assistants";
import { LANDING_COPY } from "../../content/marketing-copy";
import { AssistantLogo, AssistantLogoStack } from "../AssistantLogo";
import { ConnectMenuButton, type ConnectMenuSurface } from "./ConnectMenuButton";

interface ConnectMenuProps {
  className?: string;
  surface?: ConnectMenuSurface;
}

export function ConnectMenu({ className, surface }: Readonly<ConnectMenuProps>) {
  return (
    <ConnectMenuButton
      className={className}
      prompt={OTHER_AGENT_PROMPT}
      rows={MENU_ASSISTANTS.map(({ id, name }) => ({
        href: `${routes.connect}#${id}`,
        logo: <AssistantLogo className="size-5" id={id} />,
        name,
      }))}
      surface={surface}
    >
      <AssistantLogoStack />
      {LANDING_COPY.connectLabel}
    </ConnectMenuButton>
  );
}
