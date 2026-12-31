"use client";

import { cn } from "@huglead/ui";
import { type RefObject, useEffect, useRef, useState } from "react";
import { locationTexts } from "../lib/lead-location";

interface FittedText {
  isCut: boolean;
  location: string;
  maxWidth: number | null;
  text: string;
}

interface FittedLocation {
  fitted: FittedText | null;
  lineRef: RefObject<HTMLDivElement | null>;
  locationRef: RefObject<HTMLSpanElement | null>;
}

const LEAST_SHARE = 0.4;
const ROUNDING_PX = 3;

function widthOf(text: string, line: HTMLElement): number {
  const probe = document.createElement("span");
  probe.className = cn("invisible absolute whitespace-nowrap");
  probe.textContent = text;
  line.append(probe);
  const width = probe.offsetWidth;
  probe.remove();

  return width;
}

function wholeWidth(element: Element): number {
  return (element.querySelector("[data-truncates]") ?? element).scrollWidth;
}

function fitLocation(location: string, line: HTMLElement, own: Element | null): FittedText {
  const others = [...line.children].filter((child) => child !== own);
  const free = others.reduce((left, child) => left - wholeWidth(child), line.clientWidth);
  const room = free - ROUNDING_PX;
  const texts = locationTexts(location);
  const [whole] = texts;
  const fitting = texts.find((text) => widthOf(text, line) <= room);

  if (fitting !== undefined) {
    return { isCut: fitting !== whole, location, maxWidth: null, text: fitting };
  }

  const text = texts.at(-1) ?? whole;
  const maxWidth = Math.max(room, line.clientWidth * LEAST_SHARE);

  return { isCut: text !== whole || widthOf(text, line) > maxWidth, location, maxWidth, text };
}

export function useFittedLocation(location: string | null): FittedLocation {
  const lineRef = useRef<HTMLDivElement>(null);
  const locationRef = useRef<HTMLSpanElement>(null);
  const [fitted, setFitted] = useState<FittedText | null>(null);

  useEffect(() => {
    const line = lineRef.current;

    if (line === null || location === null) {
      return;
    }

    const observer = new ResizeObserver(() => {
      setFitted(fitLocation(location, line, locationRef.current));
    });

    for (const element of [line, ...line.children]) {
      if (element !== locationRef.current) {
        observer.observe(element);
      }
    }

    return () => observer.disconnect();
  }, [location]);

  return { fitted: fitted?.location === location ? fitted : null, lineRef, locationRef };
}
