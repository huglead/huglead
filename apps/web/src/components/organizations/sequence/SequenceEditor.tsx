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
import { useMemo, useRef, useState, type RefObject } from "react";
import { useFinishEditing } from "../../../hooks/useFinishEditing";
import { useHandedFocus } from "../../../hooks/useHandedFocus";
import { useSequenceDesk } from "../../../hooks/useSequenceDesk";
import { useSequenceKeys } from "../../../hooks/useSequenceKeys";
import { cardButton } from "../../../lib/sequence-focus";
import { EditHtmlDialog } from "./EditHtmlDialog";
import { EditingNote } from "./EditingNote";
import { SequenceActions } from "./SequenceActions";
import { SequenceFrame } from "./SequenceFrame";
import { SequenceTree } from "./SequenceTree";
import { StartDialog } from "./StartDialog";
import { StepPanel } from "./StepPanel";
import { ThingsToFixDialog } from "./ThingsToFixDialog";

type OpenDialog = "fix" | "html" | "start" | null;

const FIRST_PLACE = `${ROOT_LINE}/0`;

interface SequenceEditorProps {
  campaign: CampaignDto;
  isBackFromLogin: boolean;
  isJustPicked: boolean;
  organizationId: string;
  pressedRef: RefObject<boolean>;
  sequence: SequenceDto;
}

export function SequenceEditor({
  campaign,
  isBackFromLogin,
  isJustPicked,
  organizationId,
  pressedRef,
  sequence,
}: Readonly<SequenceEditorProps>) {
  const campaignOfSequence = { campaignId: campaign.id, organizationId };
  const { isEditing, newLeads, status, version } = sequence;
  const { addedId, chosenId, desk, draft } = useSequenceDesk({ ...campaignOfSequence, sequence });
  const { finish, isFinishing } = useFinishEditing(campaignOfSequence, desk);
  const doneRef = useHandedFocus(pressedRef, isFinishing);
  const { canRedo, canUndo, leads, locked, steps } = draft;
  const rootRef = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<OpenDialog>(isBackFromLogin && !isEditing ? "start" : null);
  const [fixing, setFixing] = useState<SequenceProblem | null>(null);
  const [openPlace, setOpenPlace] = useState<string | null>(
    isJustPicked && steps.length === 0 ? FIRST_PLACE : null,
  );
  const problems = useMemo(() => sequenceProblems(steps, leads.longest), [leads.longest, steps]);
  const chosen = chosenId === null ? null : entryOf(steps, chosenId);
  const problemsOfChosen = problems.filter(({ id }) => id === chosenId);
  const isDialogGone =
    (dialog === "html" && chosen === null) ||
    (dialog === "fix" && problems.length === 0) ||
    (dialog === "start" && problems.length > 0);
  const close = () => setDialog(null);

  if (isDialogGone) {
    setDialog(null);
  }

  if (fixing !== null && fixing.id !== chosenId) {
    setFixing(null);
  }

  useSequenceKeys({ chosenId, desk, isOff: dialog !== null || isFinishing, rootRef });

  const check = () => {
    desk.leaveField();
    desk.choose(null);

    if (problems.length > 0) {
      setDialog("fix");
    } else if (isEditing) {
      pressedRef.current = true;
      void finish();
    } else {
      setDialog("start");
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
          doneRef={doneRef}
          isEditing={isEditing}
          isFinishing={isFinishing}
          onCheck={check}
          onRedo={desk.redo}
          onUndo={desk.undo}
        />
      }
      campaign={campaign}
      isEditing={isEditing}
      notes={isEditing ? <EditingNote /> : null}
      status={status}
    >
      <div className="contents" inert={isFinishing} ref={rootRef}>
        <SequenceTree
          addedId={addedId}
          campaignId={campaign.id}
          chosenId={chosenId}
          desk={desk}
          locked={locked}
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
        {dialog === "fix" ? (
          <ThingsToFixDialog onClose={close} onFix={fix} problems={problems} steps={steps} />
        ) : null}
      </Presence>
      <Presence>
        {dialog === "start" ? (
          <StartDialog
            {...campaignOfSequence}
            desk={desk}
            newLeads={newLeads}
            onClose={close}
            steps={steps}
            version={version}
          />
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
