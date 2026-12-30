"use client";

import { ArrowUpRightIcon } from "@heroicons/react/24/outline";
import { cn, Link } from "@huglead/ui";
import type { ReactNode, Ref } from "react";

type SidebarNavItemTone = "default" | "active" | "danger";
type SidebarNavItemVariant = "nav" | "menu";

interface SidebarNavItemBase {
  badge?: ReactNode;
  icon: ReactNode;
  label: string;
  tone?: SidebarNavItemTone;
  variant?: SidebarNavItemVariant;
}

type SidebarNavItemAsLink = SidebarNavItemBase & {
  external?: "sameTab" | "newTab";
  href: string;
  onClick?: () => void;
  ref?: Ref<HTMLAnchorElement>;
};

type SidebarNavItemAsButton = SidebarNavItemBase & {
  external?: never;
  href?: never;
  onClick: () => void;
  ref?: never;
};

export type SidebarNavItemProps = SidebarNavItemAsLink | SidebarNavItemAsButton;

const variantStyles: Record<SidebarNavItemVariant, string> = {
  menu: cn("min-h-9 rounded-control-sm py-2 pointer-coarse:min-h-11"),
  nav: cn("h-9 rounded-control font-medium pointer-coarse:h-11"),
};

const toneStyles: Record<SidebarNavItemVariant, Record<SidebarNavItemTone, string>> = {
  menu: {
    active: cn("text-fg hover:bg-bg-popover-hover"),
    danger: cn("text-danger hover:bg-danger-note [&>svg:first-child]:text-danger"),
    default: cn("text-fg hover:bg-bg-popover-hover"),
  },
  nav: {
    active: cn("bg-bg-control text-fg shadow-nav [&>svg:first-child]:text-accent"),
    danger: cn("text-danger hover:bg-danger-note [&>svg:first-child]:text-danger"),
    default: cn("text-sidebar-ink hover:bg-glass/45 hover:text-fg"),
  },
};

export function SidebarNavItem(props: Readonly<SidebarNavItemProps>) {
  const { badge = null, icon, label, tone = "default", variant = "nav" } = props;

  const className = cn(
    "flex items-center gap-2.5 px-2.5 text-sm/5 hover:no-underline",
    "[&>svg:first-child]:text-sidebar-icon",
    "transition-[background-color,color] duration-150 ease-quick",
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
    variantStyles[variant],
    toneStyles[variant][tone],
  );

  const content = (
    <>
      {icon}
      <span>{label}</span>
      {badge}
      {props.external === "newTab" ? (
        <ArrowUpRightIcon aria-hidden="true" className="ml-auto size-3 shrink-0 text-fg-subtle" />
      ) : null}
    </>
  );

  if (props.href === undefined) {
    return (
      <button className={cn(className, "w-full text-left")} onClick={props.onClick} type="button">
        {content}
      </button>
    );
  }

  if (props.external === "newTab") {
    return (
      <a
        className={className}
        href={props.href}
        onClick={props.onClick}
        ref={props.ref}
        rel="noopener noreferrer"
        target="_blank"
      >
        {content}
      </a>
    );
  }

  if (props.external === "sameTab") {
    return (
      <a className={className} href={props.href} onClick={props.onClick} ref={props.ref}>
        {content}
      </a>
    );
  }

  return (
    <Link
      aria-current={tone === "active" ? "page" : undefined}
      className={className}
      href={props.href}
      onClick={props.onClick}
      ref={props.ref}
    >
      {content}
    </Link>
  );
}
