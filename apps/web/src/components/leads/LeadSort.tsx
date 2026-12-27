import { Select } from "@huglead/ui";
import { leadOrderOptions, leadOrderValue } from "../../lib/lead-order";
import type { LeadOrder } from "../../lib/leads-view";

interface LeadSortProps {
  onSort: (order: LeadOrder) => void;
  order: LeadOrder;
}

export function LeadSort({ onSort, order }: Readonly<LeadSortProps>) {
  const options = leadOrderOptions(order);

  return (
    <Select
      aria-label="Sort"
      onValueChange={(picked) => {
        const next = options.find(({ value }) => value === picked);

        if (next !== undefined) {
          onSort({ direction: next.direction, sort: next.sort });
        }
      }}
      options={options}
      prefix="Sort:"
      size="sm"
      value={leadOrderValue(order)}
      variant="text"
    />
  );
}
