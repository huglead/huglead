import { Button } from "@huglead/ui";
import { Note } from "../../Note";

interface UnsentDescriptionNoteProps {
  isBuilding: boolean;
  isOvertaken: boolean;
  onSave: () => void;
  onUseSaved: () => void;
  saved: string | null;
}

// For a description that can't be saved yet, or not without a button: somebody else was first.
export function UnsentDescriptionNote({
  isBuilding,
  isOvertaken,
  onSave,
  onUseSaved,
  saved,
}: Readonly<UnsentDescriptionNoteProps>) {
  return (
    <>
      <Note role="alert" tone="warning">
        {isOvertaken && saved !== null
          ? `Another description was saved while you were writing, and yours isn't saved: “${saved}”`
          : "Your description isn't saved yet."}
        {isBuilding
          ? " Huglead is writing your profile, so yours can be saved in a few minutes."
          : null}
      </Note>
      <div className="flex flex-wrap gap-2">
        <Button
          color="neutral"
          onClick={onSave}
          size="sm"
          softDisabled={isBuilding}
          variant="outline"
        >
          Save mine
        </Button>
        {saved === null ? null : (
          <Button color="neutral" onClick={onUseSaved} size="sm" variant="outline">
            Use the saved one
          </Button>
        )}
      </div>
    </>
  );
}
