import type { PeopleGroupDto } from "@huglead/shared/dtos";
import { cn, Link } from "@huglead/ui";
import type { ReactNode } from "react";
import { LeadPhoto } from "../../leads/LeadPhoto";

interface PersonRowProps {
  end: ReactNode;
  href: string;
  onOpen: (leadId: string) => void;
  person: PeopleGroupDto["people"][number];
}

export function PersonRow({ end, href, onOpen, person }: Readonly<PersonRowProps>) {
  const { company, id, name, role } = person;

  return (
    <li className="relative flex items-center gap-3 rounded-control p-2 transition-colors duration-150 hover:bg-bg-popover-hover">
      <LeadPhoto className="size-9" lead={person} />
      <div className="min-w-0 flex-1">
        <Link
          className={cn(
            "block truncate text-sm/5 font-medium text-fg outline-none hover:no-underline",
            "after:absolute after:inset-0 after:rounded-control focus-visible:after:outline-2",
            "focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent",
          )}
          data-lead={id}
          href={href}
          onNavigate={(event) => {
            event.preventDefault();
            onOpen(id);
          }}
          prefetch={false}
          scroll={false}
        >
          {name}
        </Link>
        <p className="truncate text-dense/4.5 text-fg-muted">{company ?? role}</p>
      </div>
      <span className="relative z-1 shrink-0 text-dense/4.5 text-fg-muted">{end}</span>
    </li>
  );
}
