"use client";

import { productLimits } from "@huglead/shared/constants";
import type { CompanyMatchDto } from "@huglead/shared/dtos";
import { companyAddress } from "@huglead/shared/utils";
import { Input, Text } from "@huglead/ui";
import { useId, useState, type KeyboardEvent } from "react";
import { comboboxOptionId } from "../../../hooks/useCombobox";
import { useCompanySearch } from "../../../hooks/useCompanySearch";
import { companySearchText } from "../../../lib/company-search";
import { ComboboxMatch } from "../../combobox/ComboboxMatch";
import { ComboboxOption } from "../../combobox/ComboboxOption";
import { CompanyLogo } from "./CompanyLogo";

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

const ADDRESS = "address";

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
  const typed = text.trim();
  const isWanted = isOpen && isTyped;
  const search = useCompanySearch({ isActive: isWanted && canSearch, organizationId, text });
  const companies = search.status === "found" ? search.companies : [];
  const type = companyAddress(typed)?.type;
  const isAddress = type === "linkedin" || type === "website";
  const keys = [
    ...companies.map(({ linkedinUrl }) => linkedinUrl),
    ...(isAddress ? [ADDRESS] : []),
  ];
  const position = highlighted === null ? -1 : keys.indexOf(highlighted);
  const line = companySearchText(search);
  const found = companies.length === 0 ? null : `${String(companies.length)} found on LinkedIn`;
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

  const renderOption = (key: string, index: number) => {
    const company = companies[index];

    return (
      <ComboboxOption
        highlighted={index === position}
        id={comboboxOptionId(listId, index)}
        key={key}
        onHighlight={() => setHighlighted(key)}
        onSelect={() => choose(index)}
        selected={false}
      >
        {company === undefined ? (
          <span className="line-clamp-2 min-w-0 font-medium wrap-anywhere text-accent">
            Use {typed}
          </span>
        ) : (
          <span className="flex min-w-0 items-center gap-2.5">
            <CompanyLogo className="size-8" logoUrl={company.logoUrl} name={company.name} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium">
                <ComboboxMatch query={typed} text={company.name} />
              </span>
              {company.description === null ? null : (
                <span className="truncate text-dense/4.5 text-fg-muted">{company.description}</span>
              )}
            </span>
          </span>
        )}
      </ComboboxOption>
    );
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
        {isShown ? (line ?? found) : null}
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
              {keys.map(renderOption)}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
