"use client";

import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { leadSearch } from "@huglead/shared/constants";
import { ButtonIcon, cn, Input } from "@huglead/ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";

interface LeadSearchProps {
  onSearch: (search: string) => void;
  search: string;
}

const SEARCH_DELAY_MS = 300;

export function LeadSearch({ onSearch, search }: Readonly<LeadSearchProps>) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(search);
  const [sent, setSent] = useState(search);
  const [shown, setShown] = useState(search);
  const settled = useDebouncedValue(text, SEARCH_DELAY_MS);

  if (shown !== search) {
    setShown(search);

    if (search !== sent) {
      setSent(search);
      setText(search);
    }
  }

  const send = (next: string) => {
    setSent(next.trim());
    onSearch(next.trim());
  };

  const sendSettled = useEffectEvent((next: string) => {
    if (next === text) {
      send(next);
    }
  });

  useEffect(() => sendSettled(settled), [settled]);

  return (
    <div className="relative min-w-0 flex-1 lg:w-60 lg:flex-none">
      <MagnifyingGlassIcon
        className={cn(
          "pointer-events-none absolute top-1/2 left-3 z-1 size-4 -translate-y-1/2",
          "text-fg-muted",
        )}
      />
      <Input
        aria-label="Search leads"
        className={cn("pr-9 pl-9 sm:h-9 [&::-webkit-search-cancel-button]:hidden")}
        enterKeyHint="search"
        maxLength={leadSearch.MAX_LENGTH}
        onBlur={() => send(text)}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search leads"
        ref={input}
        type="search"
        value={text}
      />
      {text === "" ? null : (
        <ButtonIcon
          aria-label="Clear search"
          className="absolute top-1/2 right-1.5 -translate-y-1/2"
          onClick={() => {
            setText("");
            send("");
            input.current?.focus();
          }}
          size="xs"
        >
          <XMarkIcon className="size-4" />
        </ButtonIcon>
      )}
    </div>
  );
}
