"use client";

import { PlayIcon } from "@heroicons/react/24/outline";
import type { SequenceDto, SequenceStep } from "@huglead/shared/dtos";
import { channelsOf } from "@huglead/shared/sequence";
import { Button, Modal, Text } from "@huglead/ui";
import { useId, useState } from "react";
import { useRunSequence } from "../../../hooks/useRunSequence";
import { useSending } from "../../../hooks/useSending";
import type { CampaignOfSequence } from "../../../hooks/useSequence";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";
import { todayText } from "../../../lib/sequence-start";
import { DIALOG_WIDTH } from "../../dialog-width";
import { DialogBody, DialogFooter, DialogHeader } from "../../DialogLayout";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { FactRow } from "./FactRow";
import { StartChannel } from "./StartChannel";

interface StartDialogProps extends CampaignOfSequence, Pick<SequenceDto, "newLeads" | "version"> {
  /** Nobody edits the steps of a sequence that goes on after a pause. */
  desk: SequenceDesk | null;
  onClose: () => void;
  steps: readonly SequenceStep[];
}

export function StartDialog({
  desk,
  newLeads,
  onClose,
  steps,
  version: shownVersion,
  ...campaign
}: Readonly<StartDialogProps>) {
  const titleId = useId();
  const [isSaving, setIsSaving] = useState(false);
  const { isPending, mutate: run } = useRunSequence(campaign);
  const {
    data: sending,
    isError,
    refetch,
  } = useSending(campaign.organizationId, { enabled: true, isWatched: true });
  const channels = channelsOf(steps);
  const accounts = sending?.status === "on" ? sending.accounts : [];
  const isReady = channels.every((channel) =>
    accounts.some(({ kind, state }) => kind === channel && state === "connected"),
  );
  const isStarting = isSaving || isPending;

  const close = () => {
    if (!isStarting) {
      onClose();
    }
  };

  const start = async () => {
    setIsSaving(true);
    const version = desk === null ? shownVersion : await desk.saved();
    setIsSaving(false);

    if (version === null) {
      onClose();
    } else {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
      run({ kind: "start", timeZone, version });
    }
  };

  const channelsBody = () => {
    if (sending === undefined && isError) {
      return (
        <LoadErrorRetry message="We couldn't load your accounts." onRetry={() => void refetch()} />
      );
    }

    if (sending !== undefined && sending.status !== "on") {
      return (
        <Text className="px-4 text-fg-soft">
          Sending isn&apos;t available yet. Huglead&apos;s Unipile key is missing.
        </Text>
      );
    }

    return channels.map((channel) => (
      <StartChannel
        {...campaign}
        account={accounts.find(({ kind }) => kind === channel)}
        channel={channel}
        key={channel}
        steps={steps}
      />
    ));
  };

  return (
    <Modal labelledBy={titleId} onClose={close} width={DIALOG_WIDTH}>
      <DialogHeader
        closeDisabled={isStarting}
        onClose={close}
        title="Ready to start?"
        titleId={titleId}
      />
      <DialogBody>
        {desk === null ? null : (
          <dl className="px-4">
            <FactRow name="Today">{todayText(newLeads, steps)}</FactRow>
          </dl>
        )}
        {channelsBody()}
      </DialogBody>
      <DialogFooter>
        <Button
          color="neutral"
          disabled={isStarting}
          onClick={close}
          size="dialog"
          variant="outline"
        >
          {desk === null ? "Cancel" : "Keep editing"}
        </Button>
        <Button
          autoFocus
          disabled={!isReady}
          onClick={() => void start()}
          size="dialog"
          status={isStarting ? "pending" : "idle"}
        >
          <PlayIcon aria-hidden="true" />
          Start
        </Button>
      </DialogFooter>
    </Modal>
  );
}
