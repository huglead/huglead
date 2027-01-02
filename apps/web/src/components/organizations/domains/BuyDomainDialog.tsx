"use client";

import { readDomainName } from "@huglead/shared/utils";
import { InfoHint, Modal, RadioCards } from "@huglead/ui";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { useBuyDomain } from "../../../hooks/useBuyDomain";
import { useDomainSearch, useDomainSuggestions } from "../../../hooks/useDomainSearch";
import { getErrorMessage } from "../../../lib/api-response";
import {
  domainChoices,
  domainNameErrors,
  DOMAINS_ERROR_MESSAGES,
  DOMAINS_FAILED,
  isDomainLimitReached,
  isDomainTaken,
  takenDomain,
} from "../../../lib/domains";
import { DIALOG_WIDTH } from "../../dialog-width";
import { DialogActions, DialogBody, DialogHeader } from "../../DialogLayout";
import { Note } from "../../Note";
import { DomainChoicesSkeleton } from "./DomainChoicesSkeleton";
import { DomainSearchField } from "./DomainSearchField";

interface BuyDomainDialogProps {
  onBought: () => void;
  onClose: () => void;
  organizationId: string;
}

export function BuyDomainDialog({
  onBought,
  onClose,
  organizationId,
}: Readonly<BuyDomainDialogProps>) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>();
  const suggestions = useDomainSuggestions(organizationId);
  const search = useDomainSearch(organizationId);
  const buying = useBuyDomain(organizationId);

  const { freeName, names } = domainChoices(suggestions.data?.suggestions ?? [], search.data);
  const wanted = picked === undefined ? names[0] : picked;
  const chosen = names.find((name) => name === wanted) ?? null;
  const isLoading = search.data === undefined && suggestions.isPending;
  const failure =
    search.error ?? buying.error ?? (search.data === undefined ? suggestions.error : null);

  const showFieldError = (error: string) => {
    setFieldError(error);
    inputRef.current?.focus();
  };

  const searchFor = (name: string) => {
    buying.reset();
    search.mutate(name, {
      onSuccess: ({ asked }) => {
        setPicked(asked?.isFree === true ? asked.name : null);

        if (asked?.isFree === false) {
          showFieldError(takenDomain(asked.name));
        }
      },
    });
  };

  const handleSearch = () => {
    if (text.trim() === "") {
      inputRef.current?.focus();
      return;
    }

    const { name, problem } = readDomainName(text);

    if (problem === null) {
      searchFor(name);
    } else {
      showFieldError(domainNameErrors[problem]);
    }
  };

  const close = () => {
    if (!buying.isPending) {
      onClose();
    }
  };

  const handleBuy = () => {
    if (chosen === null) {
      return;
    }

    buying.mutate(chosen, {
      onError: (err) => {
        if (isDomainTaken(err)) {
          setText(chosen);
          searchFor(chosen);
        } else if (isDomainLimitReached(err)) {
          toast.error("Your organization has a domain already.");
          onClose();
        }
      },
      onSuccess: ({ name, state }) => {
        if (state !== "checking") {
          toast.success(`${name} is yours`);
        }

        onBought();
      },
    });
  };

  return (
    <Modal labelledBy={titleId} onClose={close} width={DIALOG_WIDTH}>
      <DialogHeader
        closeDisabled={buying.isPending}
        description="The beta includes one domain."
        onClose={close}
        title="Buy a domain"
        titleId={titleId}
        titleInfo={<InfoHint about="the domain">You can&apos;t change it later.</InfoHint>}
      />

      <DialogBody>
        <DomainSearchField
          disabled={buying.isPending}
          error={fieldError}
          isSearching={search.isPending}
          onChange={(next) => {
            setText(next);
            setFieldError(null);
          }}
          onSearch={handleSearch}
          ref={inputRef}
          text={text}
        />

        {isLoading ? <DomainChoicesSkeleton /> : null}

        {names.length === 0 ? null : (
          <div aria-live="polite">
            <RadioCards
              className="gap-2"
              hideLabel
              label="Domains"
              onValueChange={(name) => {
                setPicked(name);
                setFieldError(null);
              }}
              options={names.map((name) => ({
                label: name,
                meta: name === freeName ? "Available" : undefined,
                value: name,
              }))}
              value={chosen ?? ""}
            />
          </div>
        )}

        {failure === null || isDomainTaken(failure) ? null : (
          <Note role="alert" tone="danger">
            {getErrorMessage(failure, DOMAINS_FAILED, DOMAINS_ERROR_MESSAGES)}
          </Note>
        )}
      </DialogBody>

      <DialogActions
        cancelDisabled={buying.isPending}
        disabled={chosen === null || search.isPending}
        onCancel={close}
        onConfirm={handleBuy}
        status={buying.isPending ? "pending" : "idle"}
      >
        Buy domain
      </DialogActions>
    </Modal>
  );
}
