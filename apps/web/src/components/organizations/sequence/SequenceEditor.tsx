"use client";

import type { CampaignDto, SequenceDto } from "@huglead/shared/dtos";
import {
  entryOf,
  hasSettings,
  ROOT_LINE,
  sequenceProblems,
  type SequenceProblem,
} from "@huglead/shared/sequence";
import { Presence } from "@huglead/ui";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useSequenceDesk } from "../../../hooks/useSequenceDesk";
import { useSequenceKeys } from "../../../hooks/useSequenceKeys";
import { cardButton } from "../../../lib/sequence-focus";
import { EditHtmlDialog } from "./EditHtmlDialog";
import { SequenceActions } from "./SequenceActions";
import { SequenceFrame } from "./SequenceFrame";
import { SequenceTree } from "./SequenceTree";
import { StepPanel } from "./StepPanel";
import { ThingsToFixDialog } from "./ThingsToFixDialog";

type OpenDialog = "check" | "html" | null;

const FIRST_PLACE = `${ROOT_LINE}/0`;

interface SequenceEditorProps {
  campaign: CampaignDto;
  isJustPicked: boolean;
  organizationId: string;
  sequence: SequenceDto;
}

export function SequenceEditor({
  campaign,
  isJustPicked,
  organizationId,
  sequence,
}: Readonly<SequenceEditorProps>) {
  const { addedId, chosenId, desk, draft } = useSequenceDesk({
    campaignId: campaign.id,
    organizationId,
    sequence,
  });
  const { canRedo, canUndo, leads, steps } = draft;
  const rootRef = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [fixing, setFixing] = useState<SequenceProblem | null>(null);
  const [openPlace, setOpenPlace] = useState<string | null>(
    isJustPicked && steps.length === 0 ? FIRST_PLACE : null,
  );
  const problems = useMemo(() => sequenceProblems(steps, leads.longest), [leads.longest, steps]);
  const chosen = chosenId === null ? null : entryOf(steps, chosenId);
  const problemsOfChosen = problems.filter(({ id }) => id === chosenId);
  const isDialogGone =
    (dialog === "check" && problems.length === 0) || (dialog === "html" && chosen === null);
  const close = () => setDialog(null);

  if (isDialogGone) {
    setDialog(null);
  }

  if (fixing !== null && fixing.id !== chosenId) {
    setFixing(null);
  }

  useSequenceKeys({ chosenId, desk, isOff: dialog !== null, rootRef });

  const check = () => {
    desk.leaveField();
    desk.choose(null);

    if (problems.length === 0) {
      toast.success("Nothing to fix");
    } else {
      setDialog("check");
    }
  };

  const fix = (problem: SequenceProblem) => {
    const { field, id } = problem;
    const entry = id === null ? null : entryOf(steps, id);
    setDialog(field === "html" ? "html" : null);

    if (entry === null) {
      setOpenPlace(FIRST_PLACE);
    } else if (hasSettings(entry.step.type)) {
      setFixing(field === "html" ? null : problem);
      desk.choose(id);
    } else {
      cardButton(id)?.focus();
    }
  };

  return (
    <SequenceFrame
      actions={
        <SequenceActions
          canRedo={canRedo}
          canUndo={canUndo}
          onCheck={check}
          onRedo={desk.redo}
          onUndo={desk.undo}
        />
      }
      campaign={campaign}
      status={sequence.status}
    >
      <div className="contents" ref={rootRef}>
        <SequenceTree
          addedId={addedId}
          campaignId={campaign.id}
          chosenId={chosenId}
          desk={desk}
          onOpenPlace={setOpenPlace}
          onPress={() => desk.choose(null)}
          openPlace={openPlace}
          panel={
            chosen === null ? null : (
              <StepPanel
                desk={desk}
                entry={chosen}
                fixingField={fixing?.field ?? null}
                leads={leads}
                onEditHtml={() => setDialog("html")}
                problems={problemsOfChosen}
              />
            )
          }
          problems={problems}
          steps={steps}
        />
      </div>
      <Presence>
        {dialog === "check" ? (
          <ThingsToFixDialog onClose={close} onFix={fix} problems={problems} steps={steps} />
        ) : null}
      </Presence>
      <Presence>
        {dialog === "html" &&
        chosen !== null &&
        (chosen.step.type === "email" || chosen.step.type === "followup") ? (
          <EditHtmlDialog
            context={chosen.context}
            desk={desk}
            leads={leads}
            onClose={close}
            problems={problemsOfChosen}
            step={chosen.step}
          />
        ) : null}
      </Presence>
    </SequenceFrame>
  );
}
