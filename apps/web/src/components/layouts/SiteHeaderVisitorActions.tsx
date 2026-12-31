import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { SiteHeaderAuthButtons } from "./SiteHeaderAuthButtons";
import { SiteHeaderMenuLogin } from "./SiteHeaderMenuLogin";
import { VisitorSwitch } from "./VisitorSwitch";

function DashboardButton() {
  return (
    <Button color="neutral" href={routes.dashboard} variant="outline">
      Dashboard
    </Button>
  );
}

export function SiteHeaderVisitorButtons() {
  return <VisitorSwitch signedIn={<DashboardButton />} signedOut={<SiteHeaderAuthButtons />} />;
}

export function SiteHeaderVisitorMenuLogin() {
  return <VisitorSwitch signedIn={null} signedOut={<SiteHeaderMenuLogin />} />;
}
