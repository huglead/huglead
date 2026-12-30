import type { Ref } from "react";

export function attachRef<T>(ref: Ref<T> | undefined, value: T): () => void {
  if (typeof ref === "function") {
    const detach = ref(value);

    return () => {
      if (typeof detach === "function") {
        detach();
      } else {
        ref(null);
      }
    };
  }

  if (ref === null || ref === undefined) {
    return () => undefined;
  }

  ref.current = value;

  return () => {
    ref.current = null;
  };
}
