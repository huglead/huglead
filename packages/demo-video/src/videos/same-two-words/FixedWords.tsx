import { cn } from "@huglead/ui";
import { ORIGIN, PHRASE, PHRASE_LEFT, TEXT_CLASS, ZOOM } from "./stage";

export const MARKER = { bottom: 13, left: -2.6, right: 0.9, top: -12 };

const STROKE =
  "M1.2 1.6 C18 0.5 46 1.3 72 0.7 S112 1.5 127.4 0.6 C128.9 4.6 127.6 9 128.6 13.2 C129 17 127.9 20.6 128.3 24.1 C104 25.1 80 24.1 52 24.8 S16 24.2 0.9 24.9 C-0.2 20.8 1.4 17 0.5 12.6 C0 8.6 1.5 5 1.2 1.6 Z";

interface FixedWordsProps {
  float: number;
  width: number;
}

export function FixedWords({ float, width }: Readonly<FixedWordsProps>) {
  const marker = {
    height: (MARKER.bottom - MARKER.top) * ZOOM,
    left: PHRASE_LEFT + MARKER.left * ZOOM,
    top: ORIGIN.y + MARKER.top * ZOOM,
    width: width + (MARKER.right - MARKER.left) * ZOOM,
  };

  return (
    <>
      <svg
        aria-hidden="true"
        className="absolute overflow-visible"
        preserveAspectRatio="none"
        style={{
          ...marker,
          filter:
            float > 0
              ? `drop-shadow(0 ${26 * float}px ${22 * float}px rgb(12 24 60 / ${0.34 * float}))`
              : undefined,
        }}
        viewBox="0 0 129 25.4"
      >
        <defs>
          <linearGradient id="marker" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#ffd83a" />
            <stop offset="0.05" stopColor="#ffe45c" />
            <stop offset="0.94" stopColor="#ffe45c" />
            <stop offset="1" stopColor="#ffd83a" />
          </linearGradient>
        </defs>
        <path d={STROKE} fill="url(#marker)" />
      </svg>
      <div
        className={cn("absolute whitespace-pre text-fg", TEXT_CLASS)}
        style={{
          left: PHRASE_LEFT / ZOOM,
          top: ORIGIN.y / ZOOM - 11,
          zoom: ZOOM,
        }}
      >
        {PHRASE}
      </div>
    </>
  );
}
