import * as React from "react";

/**
 * Remotion turns JSX into `React.createElement` and sets that global last, but the assistants' logos
 * need it while they load. Import this first, and use what it exports: unused, it is left out.
 */
export const { React: globalReact } = Object.assign(globalThis, { React });
