import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { addressWithoutWww } from "@huglead/shared/utils";
import { Button, cn, Text } from "@huglead/ui";
import { safeSessionSetItem } from "../../lib/storage";
import { storageKeys } from "../../lib/storage-keys";

interface SignupWebsiteRowProps {
  website: string;
}

export function SignupWebsiteRow({ website }: Readonly<SignupWebsiteRowProps>) {
  const shown = addressWithoutWww(website);

  return (
    <div
      className={cn(
        "mb-5 flex h-11 items-center gap-2.5 rounded-control-lg bg-bg-elevated pr-1.5 pl-3.5",
        "inset-ring inset-ring-border",
      )}
    >
      <GlobeAltIcon className="size-5 shrink-0 text-fg-faint" />
      <Text
        as="span"
        className="mr-auto min-w-0 truncate text-card/5 font-medium"
        data-signup-website=""
        title={shown}
      >
        {shown}
      </Text>
      <Button
        href={routes.homeWebsite}
        onClick={() => safeSessionSetItem(storageKeys.landingWebsite, website)}
        size="sm"
        variant="plain"
      >
        Change
      </Button>
    </div>
  );
}
