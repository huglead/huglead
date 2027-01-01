"use client";

import { cn } from "@huglead/ui";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { type FoldedText, foldText } from "../lib/folded-text";

interface FoldedTextOptions {
  lines: number;
  text: string;
  toggle: string;
}

interface UseFoldedTextResult {
  folded: FoldedText;
  ref: RefObject<HTMLDivElement | null>;
}

function foldIn(element: HTMLElement, { lines, text, toggle }: FoldedTextOptions): FoldedText {
  const probe = document.createElement("div");
  const ending = document.createElement("span");
  probe.className = cn("invisible absolute inset-x-0 top-0");
  ending.className = cn("inline-block font-medium whitespace-nowrap");
  ending.textContent = toggle;
  element.append(probe);

  const heightOf = (...shown: (Node | string)[]) => {
    probe.replaceChildren(...shown);
    return probe.offsetHeight;
  };
  const tallest = heightOf(Array.from({ length: lines }, () => "x").join("\n"));
  const folded = foldText(text, {
    hasRoomFor: (whole) => heightOf(whole) <= tallest,
    hasRoomForCut: (cut) => heightOf(`${cut} `, ending) <= tallest,
  });
  probe.remove();

  return folded;
}

export function useFoldedText({ lines, text, toggle }: FoldedTextOptions): UseFoldedTextResult {
  const ref = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<FoldedText>({ isCut: false, text });

  useLayoutEffect(() => {
    const element = ref.current;

    if (element === null) {
      return;
    }

    let measuredWidth = element.offsetWidth;
    const measure = () => setFolded(foldIn(element, { lines, text, toggle }));
    const observer = new ResizeObserver(() => {
      if (element.offsetWidth !== measuredWidth) {
        measuredWidth = element.offsetWidth;
        measure();
      }
    });
    measure();
    observer.observe(element);
    document.fonts.addEventListener("loadingdone", measure);

    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [lines, text, toggle]);

  return { folded, ref };
}
