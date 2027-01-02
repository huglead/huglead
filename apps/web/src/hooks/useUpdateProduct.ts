"use client";

import { errors, httpStatus, queryKeys } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, unwrapJson } from "../lib/api-response";
import { saveFromLatest, type ChangesFrom } from "../lib/save-from-latest";
import { useApiClient } from "../providers/ApiClientProvider";
import { organizationProductQuery } from "./useOrganizationProduct";
import { useSessionUser } from "./useSessionUser";

const FAILED_TEXT = "Couldn't save your changes. Please try again.";

interface UpdateProductVars {
  changes: ChangesFrom<ProductDto, UpdateProductBody> | UpdateProductBody;
  organizationId: string;
}

export function useUpdateProduct() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const userId = useSessionUser()?.id ?? null;

  const readLatest = async (organizationId: string): Promise<ProductDto> => {
    const query = organizationProductQuery(apiClient, organizationId, FAILED_TEXT);

    await queryClient.cancelQueries({ queryKey: query.queryKey });
    const latest = await queryClient.fetchQuery({ ...query, networkMode: "always", staleTime: 0 });

    if (latest === null) {
      throw new ApiError(errors.NOT_FOUND, httpStatus.NOT_FOUND);
    }

    return latest;
  };

  const send = async (
    organizationId: string,
    json: UpdateProductBody,
    version?: number,
  ): Promise<ProductDto> => {
    const body = await unwrapJson(
      () =>
        apiClient.api.organizations[":organizationId"].product.$patch({
          json,
          param: { organizationId },
          query: { version },
        }),
      FAILED_TEXT,
    );

    if (json.name !== undefined && userId !== null) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.organizations(userId) });
    }

    if (json.website !== undefined) {
      for (const queryKey of [
        queryKeys.organizationDomains(organizationId),
        queryKeys.organizationDomainSuggestions(organizationId),
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    }

    return body.data;
  };

  return useMutation<ProductDto, Error, UpdateProductVars>({
    mutationFn: async ({ changes, organizationId }) =>
      typeof changes === "function"
        ? saveFromLatest({
            changesFrom: changes,
            readLatest: () => readLatest(organizationId),
            send: (json, version) => send(organizationId, json, version),
          })
        : send(organizationId, changes),
    onSuccess: async (product, { organizationId }) => {
      const queryKey = queryKeys.organizationProduct(organizationId);

      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ProductDto | null>(queryKey, product);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.xAccountsNotFound(organizationId),
      });
    },
    scope: { id: "product" },
  });
}
