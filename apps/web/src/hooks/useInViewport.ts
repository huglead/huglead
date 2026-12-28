"use client";

import { type RefObject, useEffect, useState } from "react";

export function useInViewport(ref: RefObject<Element | null>, margin = "0px"): boolean {
  const [isInViewport, setIsInViewport] = useState(false);

  useEffect(() => {
    const element = ref.current;

    if (element === null) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => setIsInViewport(entries.at(-1)?.isIntersecting === true),
      { rootMargin: margin },
    );
    observer.observe(element);

    return () => observer.disconnect();
  }, [margin, ref]);

  return isInViewport;
}
