"use client";

import { productLimits } from "@huglead/shared/constants";
import type { CompanyMatchDto } from "@huglead/shared/dtos";
import { companyAddress } from "@huglead/shared/utils";
import { Input, Text } from "@huglead/ui";
import { useId, useState, type KeyboardEvent } from "react";
import { comboboxOptionId } from "../../../hooks/useCombobox";
import { useCompanySearch } from "../../../hooks/useCompanySearch";
import { companySearchText } from "../../../lib/company-search";
import { ComboboxOption } from "../../combobox/ComboboxOption";
import { CompanySearchOption } from "./CompanySearchOption";

interface CompanySearchFieldProps {
  canSearch: boolean;
  id: string;
  onAddress: () => void;
  onLeave: () => void;
  onPick: (company: CompanyMatchDto) => void;
  onTextChange: (text: string) => void;
  organizationId: string;
  text: string;
}

interface UseCompanyChoicesOptions {
  canSearch: boolean;
  isWanted: boolean;
  organizationId: string;
  text: string;
}

const ADDRESS = "address";

function useCompanyChoices({
  canSearch,
  isWanted,
  organizationId,
  text,
}: UseCompanyChoicesOptions) {
  const search = useCompanySearch({ isActive: isWanted && canSearch, organizationId, text });
  const companies = search.status === "found" ? search.companies : [];
  const type = companyAddress(text.trim())?.type;
  const isAddress = type === "linkedin" || type === "website";
  const keys = [
    ...companies.map(({ linkedinUrl }) => linkedinUrl),
    ...(isAddress ? [ADDRESS] : []),
  ];
  const line = companySearchText(search);
  const found = companies.length === 0 ? null : `${String(companies.length)} found on LinkedIn`;

  return { companies, isAddress, keys, line, status: line ?? found };
}

export function CompanySearchField({
  canSearch,
  id,
  onAddress,
  onLeave,
  onPick,
  onTextChange,
  organizationId,
  text,
}: Readonly<CompanySearchFieldProps>) {
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [isTyped, setIsTyped] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const isWanted = isOpen && isTyped;
  const { companies, isAddress, keys, line, status } = useCompanyChoices({
    canSearch,
    isWanted,
    organizationId,
    text,
  });
  const position = highlighted === null ? -1 : keys.indexOf(highlighted);
  const isShown = isWanted && (line !== null || keys.length > 0);

  const close = () => {
    setIsOpen(false);
    setHighlighted(null);
  };

  const choose = (index: number) => {
    const company = companies[index];
    close();
    setIsTyped(false);

    if (company === undefined) {
      onAddress();
    } else {
      onPick(company);
    }
  };

  const highlight = (index: number) => {
    setHighlighted(keys[index] ?? null);
    document.getElementById(comboboxOptionId(listId, index))?.scrollIntoView({ block: "nearest" });
  };

  const handleArrow = (step: -1 | 1) => {
    if (!isShown) {
      setIsOpen(true);
    } else if (step === 1) {
      highlight(Math.min(position + 1, keys.length - 1));
    } else {
      highlight(position === -1 ? keys.length - 1 : Math.max(position - 1, 0));
    }
  };

  const handleEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!isShown) {
      return;
    }

    event.preventDefault();

    if (position === -1 && !isAddress) {
      close();
    } else {
      choose(position);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        handleArrow(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        handleArrow(-1);
        break;
      case "Enter":
        handleEnter(event);
        break;
      case "Escape":
        if (isShown) {
          event.preventDefault();
          close();
        }

        break;
    }
  };

  return (
    <div className="relative">
      <Input
        aria-activedescendant={
          isShown && position !== -1 ? comboboxOptionId(listId, position) : undefined
        }
        aria-autocomplete="list"
        aria-controls={isShown ? listId : undefined}
        aria-expanded={isShown}
        aria-required
        autoComplete="off"
        autoFocus
        enterKeyHint={isShown ? "done" : undefined}
        id={id}
        maxLength={productLimits.website.MAX_LENGTH}
        onBlur={() => {
          close();
          onLeave();
        }}
        onChange={(event) => {
          setIsOpen(true);
          setIsTyped(true);
          setHighlighted(null);
          onTextChange(event.target.value);
        }}
        onClick={() => setIsOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder="Type to search"
        role="combobox"
        size="roomy"
        spellCheck={false}
        type="text"
        value={text}
      />
      <Text className="sr-only" role="status">
        {isShown ? status : null}
      </Text>
      {isShown ? (
        <div
          className="absolute inset-x-0 top-full z-10 mt-2 rounded-menu bg-bg-popover p-1.5 shadow-popover motion-safe:animate-popover-in"
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className="max-h-60 overflow-y-auto overscroll-contain">
            {line === null ? null : (
              <Text aria-hidden="true" as="div" className="px-2.5 py-2 text-fg-muted">
                {line}
              </Text>
            )}
            <ul aria-label="Companies" className="flex flex-col gap-px" id={listId} role="listbox">
              {keys.map((key, index) => (
                <ComboboxOption
                  highlighted={index === position}
                  id={comboboxOptionId(listId, index)}
                  key={key}
                  onHighlight={() => setHighlighted(key)}
                  onSelect={() => choose(index)}
                  selected={false}
                >
                  <CompanySearchOption company={companies[index]} typed={text.trim()} />
                </ComboboxOption>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
