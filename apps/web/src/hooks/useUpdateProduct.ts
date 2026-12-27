"use client";

import { errors, httpStatus, queryKeys } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { organizationProductQuery } from "./useOrganizationProduct";
import { useSessionUser } from "./useSessionUser";

const FAILED_TEXT = "Couldn't save your changes. Please try again.";

type ChangesFrom = (latest: ProductDto) => UpdateProductBody | null;

interface UpdateProductVars {
  // A function gets the product as it is stored right before the save, so that it can keep what
  // others changed. It returns null when there is nothing to send.
  changes: ChangesFrom | UpdateProductBody;
  organizationId: string;
}

export function useUpdateProduct() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const userId = useSessionUser()?.id ?? null;

  const readLatest = async (organizationId: string): Promise<ProductDto> => {
    const query = organizationProductQuery(apiClient, organizationId, FAILED_TEXT);

    // A read that is already on its way may be older than another editor's last change.
    await queryClient.cancelQueries({ queryKey: query.queryKey });
    const latest = await queryClient.fetchQuery({ ...query, networkMode: "always", staleTime: 0 });

    if (latest === null) {
      throw new ApiError(errors.NOT_FOUND, httpStatus.NOT_FOUND);
    }

    return latest;
  };

  const send = async (organizationId: string, json: UpdateProductBody): Promise<ProductDto> => {
    const body = await unwrapJson(
      () =>
        apiClient.api.organizations[":organizationId"].product.$patch({
          json,
          param: { organizationId },
        }),
      FAILED_TEXT,
    );

    if (json.name !== undefined && userId !== null) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.organizations(userId) });
    }

    return body.data;
  };

  return useMutation<ProductDto, Error, UpdateProductVars>({
    mutationFn: async ({ changes, organizationId }) => {
      if (typeof changes !== "function") {
        return send(organizationId, changes);
      }

      const latest = await readLatest(organizationId);
      const merged = changes(latest);

      return merged === null ? latest : send(organizationId, merged);
    },
    onSuccess: async (product, { organizationId }) => {
      const queryKey = queryKeys.organizationProduct(organizationId);

      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ProductDto | null>(queryKey, product);
    },
    // One line for all organizations: which one it is comes only with the request.
    scope: { id: "product" },
  });
}
