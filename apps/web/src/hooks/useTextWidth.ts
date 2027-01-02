"use client";

import { useEffect, useState } from "react";
import type { MeasureText } from "../lib/sequence-layout";

const FONT = "500 14px";
const AVERAGE_LETTER_WIDTH = 8;

function createRuler(): MeasureText {
  const pen = document.createElement("canvas").getContext("2d");

  if (pen === null) {
    return (text) => text.length * AVERAGE_LETTER_WIDTH;
  }

  pen.font = `${FONT} ${getComputedStyle(document.body).fontFamily}`;
  return (text) => pen.measureText(text).width;
}

export function useTextWidth(): MeasureText {
  const [ruler, setRuler] = useState(createRuler);

  useEffect(() => {
    let isShown = true;

    void document.fonts.ready.then(() => {
      if (isShown) {
        setRuler(createRuler);
      }
    });

    return () => {
      isShown = false;
    };
  }, []);

  return ruler;
}
