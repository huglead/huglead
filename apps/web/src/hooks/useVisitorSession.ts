"use client";

import { queryKeys } from "@huglead/shared/constants";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { authClient } from "../lib/auth-client";
import { saveSignedIn } from "../lib/signed-in-flag";

interface VisitorSession {
  userId: string | null | undefined;
}

export function useVisitorSession(): VisitorSession {
  const { data } = useQuery({
    queryKey: queryKeys.visitorSession(),
    queryFn: async (): Promise<string | null> => {
      const { data: session, error } = await authClient.getSession();

      if (error !== null) {
        throw new Error(error.message ?? "Couldn't load the session");
      }

      const userId = session?.user.id ?? null;
      saveSignedIn(userId !== null);
      return userId;
    },
    gcTime: Infinity,
    refetchOnReconnect: false,
    retry: false,
    retryOnMount: false,
    staleTime: Infinity,
  });

  return { userId: data };
}

export function useSetVisitorSession(): (userId: string | null) => void {
  const queryClient = useQueryClient();

  return useCallback(
    (userId: string | null) => {
      saveSignedIn(userId !== null);
      queryClient.setQueryData<string | null>(queryKeys.visitorSession(), userId);
    },
    [queryClient],
  );
}

export function usePublishVisitorSession(userId: string | null, isKnown: boolean): void {
  const setVisitorSession = useSetVisitorSession();

  useEffect(() => {
    if (isKnown) {
      setVisitorSession(userId);
    }
  }, [isKnown, setVisitorSession, userId]);
}
