"use client";

import { productLimits } from "@huglead/shared/constants";
import { cn, Input, LabeledField, Modal, Text } from "@huglead/ui";
import { useEffect, useEffectEvent, useId, useState, type SubmitEvent } from "react";
import { useCompanyDetails } from "../../../hooks/useCompanyDetails";
import { companyDetailsText } from "../../../lib/company-search";
import {
  checkedCompetitor,
  competitorDraft,
  firstProblem,
  pickProblems,
  shownFields,
  withPicked,
  withSortedAddress,
  withTyped,
  type CompetitorContext,
} from "../../../lib/competitor-draft";
import {
  NO_PROBLEMS,
  typedCompetitor,
  type CompanyPage,
  type Competitor,
  type CompetitorField,
} from "../../../lib/competitors";
import { DIALOG_WIDTH } from "../../dialog-width";
import { DialogActions, DialogBody, DialogHeader } from "../../DialogLayout";
import { CompanySearchField } from "./CompanySearchField";

interface LinkField {
  label: string;
  name: Exclude<CompetitorField, "name">;
  placeholder: string;
}

const LINK_FIELDS: readonly LinkField[] = [
  { label: "Website", name: "website", placeholder: "acme.com" },
  { label: "LinkedIn", name: "linkedin", placeholder: "linkedin.com/company/acme" },
  { label: "X", name: "x", placeholder: "@acme" },
];

interface CompetitorDialogProps extends CompetitorContext {
  canSearch: boolean;
  onClose: () => void;
  onClosed: () => void;
  onSave: (competitor: Competitor) => void;
  organizationId: string;
  stored: Competitor | null;
}

export function CompetitorDialog({
  canSearch,
  onClose,
  onClosed,
  onSave,
  organizationId,
  others,
  own,
  stored,
}: Readonly<CompetitorDialogProps>) {
  const formId = useId();
  const titleId = useId();
  const [draft, setDraft] = useState(() => competitorDraft(stored));
  const [problems, setProblems] = useState(NO_PROBLEMS);
  const [lookedUp, setLookedUp] = useState<CompanyPage | null>(null);
  const search = useCompanyDetails({ company: lookedUp, organizationId });
  const details = search.status === "found" ? search.details : null;
  const fields = shownFields(draft, details);
  const isSearching = search.status === "searching";
  const line = companyDetailsText(search, { website: fields.website === "", x: fields.x === "" });
  const context = { others, own };

  const afterClosing = useEffectEvent(onClosed);
  useEffect(() => () => afterClosing(), []);

  const type = (field: CompetitorField, text: string) => {
    setProblems((current) => ({ ...current, [field]: null }));
    setDraft((current) => withTyped(current, field, text));
  };

  const pick = (company: CompanyPage) => {
    const refusal = pickProblems(company, context);
    setProblems(refusal ?? NO_PROBLEMS);
    setDraft((current) => withPicked(current, company));
    setLookedUp(refusal === null && canSearch ? company : null);
  };

  const sortAddress = () => setDraft(withSortedAddress);

  const handleAddress = () => {
    const { linkedinUrl = null, name = "" } = typedCompetitor(fields.name) ?? {};

    if (stored === null && linkedinUrl !== null) {
      pick({ linkedinUrl, name });
    } else {
      sortAddress();
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // React hands the event on to the form that the dialog was opened from.
    event.stopPropagation();
    const { competitor, problems: found } = checkedCompetitor(draft, details, context);

    if (found === null) {
      onSave(competitor);
    } else {
      sortAddress();
      setProblems(found);
      document.getElementById(`${formId}-${firstProblem(found) ?? "name"}`)?.focus();
    }
  };

  return (
    <Modal labelledBy={titleId} onClose={onClose} width={DIALOG_WIDTH}>
      <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={handleSubmit}>
        <DialogHeader
          onClose={onClose}
          title={
            <span className="line-clamp-2 wrap-anywhere">
              {stored === null ? "Add a competitor" : `Edit ${stored.name}`}
            </span>
          }
          titleId={titleId}
        />
        <DialogBody>
          <LabeledField
            error={problems.name ?? undefined}
            htmlFor={`${formId}-name`}
            label="Name"
            required
          >
            <CompanySearchField
              canSearch={canSearch}
              id={`${formId}-name`}
              onAddress={handleAddress}
              onLeave={sortAddress}
              onPick={pick}
              onTextChange={(text) => type("name", text)}
              organizationId={organizationId}
              text={fields.name}
            />
          </LabeledField>
          {LINK_FIELDS.map(({ label, name, placeholder }) => (
            <LabeledField
              error={problems[name] ?? undefined}
              htmlFor={`${formId}-${name}`}
              key={name}
              label={label}
            >
              <Input
                autoCapitalize="none"
                autoComplete="off"
                id={`${formId}-${name}`}
                maxLength={productLimits.website.MAX_LENGTH}
                onChange={(event) => type(name, event.target.value)}
                placeholder={isSearching ? "Looking\u2026" : placeholder}
                size="roomy"
                spellCheck={false}
                type="text"
                value={fields[name]}
              />
            </LabeledField>
          ))}
          <Text
            className={cn(isSearching ? "sr-only" : "text-dense/4.5 text-fg-muted empty:sr-only")}
            role="status"
          >
            {line}
          </Text>
        </DialogBody>
        <DialogActions onCancel={onClose} type="submit">
          {stored === null ? "Add" : "Save"}
        </DialogActions>
      </form>
    </Modal>
  );
}
