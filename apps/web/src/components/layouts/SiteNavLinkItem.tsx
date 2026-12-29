import { Link } from "@huglead/ui";
import type { MouseEventHandler } from "react";
import { HoverPrefetchLink } from "../HoverPrefetchLink";
import type { SiteNavLink } from "./site-nav.constant";

interface SiteNavLinkItemProps {
  className: string;
  currentPath: string | undefined;
  link: SiteNavLink;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

export function SiteNavLinkItem({
  className,
  currentPath,
  link,
  onClick,
}: Readonly<SiteNavLinkItemProps>) {
  const { href, label, rel, target } = link;

  return (
    <li>
      {target === "_blank" ? (
        <Link className={className} href={href} onClick={onClick} rel={rel} target={target}>
          {label}
        </Link>
      ) : (
        <HoverPrefetchLink
          aria-current={href === currentPath ? "page" : undefined}
          className={className}
          href={href}
          onClick={onClick}
        >
          {label}
        </HoverPrefetchLink>
      )}
    </li>
  );
}
