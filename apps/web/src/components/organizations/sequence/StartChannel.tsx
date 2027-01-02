import type { SendingAccountDto, SendingAccountKind, SequenceStep } from "@huglead/shared/dtos";
import { Heading } from "@huglead/ui";
import type { CampaignOfSequence } from "../../../hooks/useSequence";
import { sendingAccountNames, sendingAccountView } from "../../../lib/sending";
import { dailyLimitText } from "../../../lib/sequence-start";
import { ChannelIcon } from "./ChannelIcon";
import { FactRow } from "./FactRow";
import { SignInButton } from "./SignInButton";

const SIGN_INS: Partial<Record<SendingAccountDto["state"], string>> = {
  not_connected: "Connect",
  signed_out: "Sign in again",
};

interface StartChannelProps extends CampaignOfSequence {
  account: SendingAccountDto | undefined;
  channel: SendingAccountKind;
  steps: readonly SequenceStep[];
}

export function StartChannel({
  account,
  channel,
  steps,
  ...campaign
}: Readonly<StartChannelProps>) {
  const limit = dailyLimitText(steps, channel);
  const signIn = account === undefined ? undefined : SIGN_INS[account.state];

  return (
    <section className="rounded-note px-4 py-3.5 ring ring-border-strong">
      <Heading className="mb-2.5 flex items-center gap-2 text-sm/5 tracking-body" level={5}>
        <ChannelIcon channel={channel} className="size-4" />
        {sendingAccountNames[channel]}
      </Heading>
      <dl className="flex flex-col gap-1.5">
        {limit === null ? null : <FactRow name="Daily limit">{limit}</FactRow>}
        <FactRow name="Sent from">
          {account === undefined ? (
            <span aria-hidden="true" className="skeleton block h-5 w-32 rounded-chip" />
          ) : (
            <span className="flex items-center justify-between gap-3">
              {(account.state === "connected" ? account.name : null) ??
                sendingAccountView(account, true).status}
              {signIn === undefined ? null : (
                <SignInButton
                  {...campaign}
                  color="neutral"
                  isStarting
                  kind={channel}
                  state={account.state}
                  variant="outline"
                >
                  {signIn}
                </SignInButton>
              )}
            </span>
          )}
        </FactRow>
      </dl>
    </section>
  );
}
