import type { ContentAccountDto } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import { contentPlaces } from "../../lib/content-accounts";
import { ContentNetworkLogo } from "./ContentNetworkLogo";

interface ContentAccountsButtonProps {
  accounts: readonly ContentAccountDto[];
  onClick: () => void;
}

export function ContentAccountsButton({ accounts, onClick }: Readonly<ContentAccountsButtonProps>) {
  return (
    <Button className="shrink-0" color="neutral" onClick={onClick} variant="outline">
      <span className="mr-0.5 flex gap-1.25 text-logo-mono max-[24rem]:hidden">
        {contentPlaces(accounts)
          .filter(({ account }) => account !== null)
          .map(({ network }) => (
            <ContentNetworkLogo className="size-4" key={network} network={network} />
          ))}
      </span>
      Accounts
    </Button>
  );
}
