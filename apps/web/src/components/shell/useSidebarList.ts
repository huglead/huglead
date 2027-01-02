"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

interface SidebarList {
  areaRef: RefObject<HTMLDivElement | null>;
  footerRef: RefObject<HTMLDivElement | null>;
  hasFooterRoom: boolean;
  listRef: RefObject<HTMLElement | null>;
}

interface OfferedPages {
  isDomainsOffered: boolean;
  isSendingOffered: boolean;
  isSequenceOffered: boolean;
}

export function useSidebarList(
  mobileOpen: boolean,
  { isDomainsOffered, isSendingOffered, isSequenceOffered }: OfferedPages,
): SidebarList {
  const pathname = usePathname();
  const areaRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const [hasFooterRoom, setHasFooterRoom] = useState(false);

  useLayoutEffect(() => {
    listRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [isDomainsOffered, isSendingOffered, isSequenceOffered, mobileOpen, pathname]);

  useLayoutEffect(() => {
    const area = areaRef.current;
    const footer = footerRef.current;
    const list = listRef.current;

    if (area === null || footer === null || list === null) {
      return undefined;
    }

    const observer = new ResizeObserver(() => {
      setHasFooterRoom(list.offsetHeight + footer.offsetHeight <= area.offsetHeight);
    });

    observer.observe(area);
    observer.observe(footer);
    observer.observe(list);

    return () => observer.disconnect();
  }, []);

  return { areaRef, footerRef, hasFooterRoom, listRef };
}
