"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ConnectedAppDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

const UNNAMED_APP = "Unnamed app";

export interface ConnectedApp extends ConnectedAppDto {
  name: string;
}

function nameApps(apps: ConnectedAppDto[]): ConnectedApp[] {
  return apps.map((app) => ({ ...app, name: app.name ?? UNNAMED_APP }));
}

export function useConnectedApps() {
  const apiClient = useApiClient();

  const query = useQuery({
    queryKey: queryKeys.connectedApps(),
    queryFn: async (): Promise<ConnectedAppDto[]> => {
      const body = await unwrapJson(
        () => apiClient.api.account["connected-apps"].$get(),
        "Failed to load the connected apps",
      );

      return body.data;
    },
    refetchOnWindowFocus: "always",
    select: nameApps,
    staleTime: 0,
  });
  const { refetch } = query;

  useEffect(() => {
    const askAgain = () => void refetch({ cancelRefetch: false });

    window.addEventListener("focus", askAgain);
    return () => window.removeEventListener("focus", askAgain);
  }, [refetch]);

  return query;
}
