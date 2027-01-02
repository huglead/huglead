import { MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { Button, cn, ErrorMessage, Field, Input } from "@huglead/ui";
import type { Ref, SubmitEvent } from "react";

const LABEL = "Search for a domain";
const MAX_LENGTH = 100;

interface DomainSearchFieldProps {
  disabled: boolean;
  error: string | null;
  isSearching: boolean;
  onChange: (text: string) => void;
  onSearch: () => void;
  ref: Ref<HTMLInputElement>;
  text: string;
}

export function DomainSearchField({
  disabled,
  error,
  isSearching,
  onChange,
  onSearch,
  ref,
  text,
}: Readonly<DomainSearchFieldProps>) {
  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch();
  };

  return (
    <form className="flex items-start gap-2" noValidate onSubmit={handleSubmit} role="search">
      <Field className="min-w-0 flex-1" invalid={error !== null}>
        <div className="relative">
          <MagnifyingGlassIcon
            className={cn(
              "pointer-events-none absolute top-1/2 left-3.25 z-1 size-4.5 -translate-y-1/2",
              "text-fg-muted",
            )}
          />
          <Input
            aria-label={LABEL}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className="pl-9.5"
            disabled={disabled}
            enterKeyHint="search"
            inputMode="url"
            maxLength={MAX_LENGTH}
            onChange={(event) => onChange(event.target.value)}
            placeholder={LABEL}
            ref={ref}
            spellCheck={false}
            value={text}
          />
        </div>
        {error === null ? null : <ErrorMessage match>{error}</ErrorMessage>}
      </Field>

      <Button
        className="h-10 max-sm:h-11"
        color="neutral"
        disabled={disabled}
        size="dialog"
        status={isSearching ? "pending" : "idle"}
        type="submit"
        variant="outline"
      >
        Search
      </Button>
    </form>
  );
}
