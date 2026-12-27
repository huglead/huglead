import { cn } from "@huglead/ui";
import { MessageBubble } from "@web/components/leads/MessageBubble";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cancelRender, useDelayRender } from "remotion";
import { MESSAGE } from "./script";
import { LINE, PHRASE, TEXT_CLASS, ZOOM } from "./stage";

const TOLERANCE = 0.5;
const PADDING = { x: 14, y: 12 };
export const BUBBLE_WIDTH = 186;
const PHRASE_ROW = 2;

export function phraseRange(text: HTMLElement): Range {
  const node = text.firstChild;
  const start = text.textContent.indexOf(PHRASE);

  if (!(node instanceof Text) || start === -1) {
    throw new Error(`The message bubble no longer holds "${PHRASE}" in one text node.`);
  }

  const range = new Range();
  range.setStart(node, start);
  range.setEnd(node, start + PHRASE.length);
  return range;
}

interface MeasureProps {
  onMeasure: (width: number) => void;
}

function Measure({ onMeasure }: Readonly<MeasureProps>) {
  const phrase = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const read = async () => {
      await document.fonts.ready;

      if (!phrase.current || !bubble.current || !text.current) {
        return;
      }

      const box = bubble.current.getBoundingClientRect();
      const words = phraseRange(text.current).getClientRects();
      const [row] = words;
      const line = phrase.current.getBoundingClientRect();
      const lineTop = box.top + (PADDING.y + PHRASE_ROW * LINE) * ZOOM;

      if (row === undefined || words.length !== 1) {
        throw new Error(`"${PHRASE}" wraps in the message bubble. Change BUBBLE_WIDTH.`);
      }

      const drift = [row.left - box.left - PADDING.x * ZOOM, row.top - lineTop - line.top];

      if (drift.some((value) => Math.abs(value) > TOLERANCE)) {
        throw new Error(`The bubble's words miss the fixed words by ${drift.join(", ")} px.`);
      }

      onMeasure(line.width);
    };

    read().catch((error: unknown) => cancelRender(error));
  }, [onMeasure]);

  return (
    <div className="invisible absolute top-0 left-0" style={{ zoom: ZOOM }}>
      <div className={cn("w-max whitespace-pre", TEXT_CLASS)}>
        <span ref={phrase}>{PHRASE}</span>
      </div>
      <div ref={bubble} style={{ width: BUBBLE_WIDTH }}>
        <MessageBubble message={MESSAGE} textRef={text} />
      </div>
    </div>
  );
}

interface MeasuredProps {
  children: (width: number) => ReactNode;
}

export function Measured({ children }: Readonly<MeasuredProps>) {
  const { continueRender, delayRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Measuring the two words"));
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    if (width !== null) {
      continueRender(handle);
    }
  }, [continueRender, handle, width]);

  return width === null ? <Measure onMeasure={setWidth} /> : children(width);
}
