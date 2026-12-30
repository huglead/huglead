import type { ContentNetwork, ContentVersionDto, ContentVersionState } from "@huglead/shared/dtos";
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

const BUSY_STATES: ReadonlySet<ContentVersionState> = new Set(["sending", "writing"]);

const PROBLEMS: Partial<Record<ContentVersionState, string>> = {
  failed: "not written",
  not_sent: "not posted",
  unsure: "not confirmed",
};

export function PostNetworks({ onPick, shown, versions }: Readonly<PostNetworksProps>) {
  return (
    <div aria-label="Version" className="mr-auto flex gap-0.5" role="group">
      {versions.map(({ network, state }) => {
        const isShown = network === shown;
        const isBusy = BUSY_STATES.has(state);
        const name = CONTENT_NETWORK_NAMES[network];
        const problem = PROBLEMS[state];

        return (
          <ActionHint hint={name} key={network}>
            <ButtonIcon
              active={isShown}
              aria-busy={isBusy || undefined}
              aria-label={problem === undefined ? name : `${name}, ${problem}`}
              aria-pressed={isShown}
              className="text-logo-mono pointer-coarse:size-11"
              onClick={() => onPick(network)}
              size="md"
            >
              <ContentNetworkLogo
                className={cn("size-4.5", isShown ? "" : "opacity-60")}
                network={network}
              />
              {isBusy ? (
                <span className="absolute inset-0 grid place-items-center">
                  <LoadingRing size="around-logo" />
                </span>
              ) : null}
              {problem === undefined ? null : (
                <span className="absolute top-1.25 right-1.25 size-1.75 rounded-full bg-danger" />
              )}
            </ButtonIcon>
          </ActionHint>
        );
      })}
    </div>
  );
}
