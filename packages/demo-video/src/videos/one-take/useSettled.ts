import { useLayoutEffect } from "react";
import { useDelayRender } from "remotion";

/** Some of the app's parts measure themselves and take their final shape one frame late, so the picture waits. */
export function useSettled(): void {
  const { continueRender, delayRender } = useDelayRender();

  useLayoutEffect(() => {
    const handle = delayRender("Settling what measures itself");
    const settle = () => continueRender(handle);
    requestAnimationFrame(() => requestAnimationFrame(settle));
    return settle;
  }, [continueRender, delayRender]);
}
