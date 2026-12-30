import type { ContentNetwork, ContentVersionDto } from "@huglead/shared/dtos";
import { ActionHint, ButtonIcon, cn } from "@huglead/ui";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";
import { LoadingRing } from "../LoadingRing";
import { ContentNetworkLogo } from "./ContentNetworkLogo";

export type VersionState = Pick<ContentVersionDto, "network" | "state">;

interface PostNetworksProps {
  onPick: (network: ContentNetwork) => void;
  shown: ContentNetwork | null;
  versions: readonly VersionState[];
}

export function PostNetworks({ onPick, shown, versions }: Readonly<PostNetworksProps>) {
  return (
    <div aria-label="Version" className="mr-auto flex gap-0.5" role="group">
      {versions.map(({ network, state }) => {
        const isShown = network === shown;
        const name = CONTENT_NETWORK_NAMES[network];

        return (
          <ActionHint hint={name} key={network}>
            <ButtonIcon
              active={isShown}
              aria-busy={state === "writing" || undefined}
              aria-label={state === "failed" ? `${name}, not written` : name}
              aria-pressed={isShown}
              className="text-logo-mono pointer-coarse:size-11"
              onClick={() => onPick(network)}
              size="md"
            >
              <ContentNetworkLogo
                className={cn("size-4.5", isShown ? "" : "opacity-60")}
                network={network}
              />
              {state === "writing" ? (
                <span className="absolute inset-0 grid place-items-center">
                  <LoadingRing size="around-logo" />
                </span>
              ) : null}
              {state === "failed" ? (
                <span className="absolute top-1.25 right-1.25 size-1.75 rounded-full bg-danger" />
              ) : null}
            </ButtonIcon>
          </ActionHint>
        );
      })}
    </div>
  );
}
