"use client";

import { useEffect } from "react";

interface LoginReturn<Confirmation> {
  confirmation: Confirmation | null;
}

export function useLoginReturn<Confirmation>(
  returned: LoginReturn<Confirmation> | null,
  confirm: (confirmation: Confirmation) => void,
): void {
  useEffect(() => {
    if (returned === null) {
      return;
    }

    window.history.replaceState(null, "", window.location.pathname);

    if (returned.confirmation !== null) {
      confirm(returned.confirmation);
    }
  }, [confirm, returned]);
}
