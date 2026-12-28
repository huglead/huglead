import { Button, cn } from "@huglead/ui";
import { websiteIssueHelp, type WebsiteIssue } from "../../lib/website-issue";
import { Note } from "../Note";
import { UnpaidOrganizationLinks } from "./UnpaidOrganizationLinks";

interface OnboardingWebsiteIssueProps {
  disabled: boolean;
  issue: WebsiteIssue;
  onFillIn: (website: string | null) => void;
  website: string;
}

export function OnboardingWebsiteIssue({
  disabled,
  issue,
  onFillIn,
  website,
}: Readonly<OnboardingWebsiteIssueProps>) {
  const { keepsWebsite, message, offers } = websiteIssueHelp[issue];

  return (
    <Note
      action={
        offers === "form" ? (
          <Button
            className="max-sm:w-full"
            color="neutral"
            disabled={disabled}
            onClick={() => onFillIn(keepsWebsite && website !== "" ? website : null)}
            size="sm"
            variant="outline"
          >
            Fill it in
          </Button>
        ) : offers === "organizations" ? (
          <UnpaidOrganizationLinks />
        ) : undefined
      }
      className={cn(
        offers === "form" ? "max-sm:flex-wrap max-sm:items-start" : "flex-wrap items-start",
      )}
      role="alert"
      tone="warning"
    >
      {message}
    </Note>
  );
}
