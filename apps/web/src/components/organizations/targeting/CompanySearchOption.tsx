import type { CompanyMatchDto } from "@huglead/shared/dtos";
import { ComboboxMatch } from "../../combobox/ComboboxMatch";
import { CompanyLogo } from "./CompanyLogo";

interface CompanySearchOptionProps {
  company: CompanyMatchDto | undefined;
  typed: string;
}

export function CompanySearchOption({ company, typed }: Readonly<CompanySearchOptionProps>) {
  if (company === undefined) {
    return (
      <span className="line-clamp-2 min-w-0 font-medium wrap-anywhere text-accent">
        Use {typed}
      </span>
    );
  }

  const { description, logoUrl, name } = company;

  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <CompanyLogo className="size-8" logoUrl={logoUrl} name={name} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">
          <ComboboxMatch query={typed} text={name} />
        </span>
        {description === null ? null : (
          <span className="truncate text-dense/4.5 text-fg-muted">{description}</span>
        )}
      </span>
    </span>
  );
}
