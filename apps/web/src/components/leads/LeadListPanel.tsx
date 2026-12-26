import { ChevronDownIcon, ChevronUpIcon } from "@heroicons/react/24/outline";
import { leadSortDirections } from "@huglead/shared/constants";
import type { LeadSort, SortDirection } from "@huglead/shared/dtos";
import { Button, cn } from "@huglead/ui";
import type { AriaAttributes, ReactNode } from "react";
import { nextLeadOrder } from "../../lib/lead-order";
import type { LeadOrder } from "../../lib/leads-view";
import { LEAD_GRID_CLASS, LEAD_HEAD_CLASS, LEAD_LIST_CLASS } from "./lead-list-styles";

interface LeadSorting {
  onSort: (order: LeadOrder) => void;
  order: LeadOrder;
}

interface LeadListPanelProps {
  children: ReactNode;
  dimmed?: boolean;
  sorting?: LeadSorting;
}

interface LeadColumnHeadProps {
  atEnd?: boolean;
  label: string;
  sort: LeadSort;
  sorting: LeadSorting | undefined;
}

const ariaSorts: Record<SortDirection, AriaAttributes["aria-sort"]> = {
  asc: "ascending",
  desc: "descending",
};

function LeadColumnHead({ atEnd = false, label, sort, sorting }: Readonly<LeadColumnHeadProps>) {
  if (sorting === undefined) {
    return (
      <div className={cn(atEnd ? "text-right" : "")} role="columnheader">
        {label}
      </div>
    );
  }

  const { onSort, order } = sorting;
  const isShown = order.sort === sort;
  const direction = isShown ? order.direction : leadSortDirections[sort];
  const Icon = direction === "asc" ? ChevronUpIcon : ChevronDownIcon;

  return (
    <div
      aria-sort={isShown ? ariaSorts[direction] : "none"}
      className={cn("flex", atEnd ? "justify-end" : "")}
      role="columnheader"
    >
      <Button
        className={cn("group/sort gap-1", atEnd ? "flex-row-reverse" : "")}
        color={isShown ? "strong" : "neutral"}
        onClick={() => onSort(nextLeadOrder(order, sort))}
        size="sm"
        variant="bare"
      >
        {label}
        <Icon
          className={cn(
            "size-3 shrink-0 stroke-2",
            isShown
              ? ""
              : cn(
                  "text-fg-faint opacity-0 transition-opacity duration-150",
                  "group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100",
                ),
          )}
        />
      </Button>
    </div>
  );
}

export function LeadListPanel({ children, dimmed = false, sorting }: Readonly<LeadListPanelProps>) {
  return (
    <div
      aria-busy={dimmed}
      aria-label="Leads"
      className={cn(LEAD_GRID_CLASS, "transition-opacity duration-150", dimmed ? "opacity-60" : "")}
      role="table"
    >
      <div className={LEAD_HEAD_CLASS} role="row">
        <LeadColumnHead label="Contact" sort="contact" sorting={sorting} />
        <LeadColumnHead label="Company" sort="company" sorting={sorting} />
        <LeadColumnHead label="Signal" sort="signal" sorting={sorting} />
        <LeadColumnHead atEnd label="AI score" sort="score" sorting={sorting} />
        <LeadColumnHead label="Status" sort="status" sorting={sorting} />
        <div role="columnheader">Found</div>
        <div role="columnheader">
          <span className="sr-only">Actions</span>
        </div>
      </div>
      <div className={LEAD_LIST_CLASS} role="rowgroup">
        {children}
      </div>
    </div>
  );
}
