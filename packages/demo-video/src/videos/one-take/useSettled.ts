import { useLayoutEffect } from "react";
import { useDelayRender } from "remotion";

export function useSettled(): void {
  const { continueRender, delayRender } = useDelayRender();

  useLayoutEffect(() => {
    const handle = delayRender("Settling what measures itself");
    const settle = () => continueRender(handle);
    requestAnimationFrame(() => requestAnimationFrame(settle));
    return settle;
  }, [continueRender, delayRender]);
}
