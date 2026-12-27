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
const MOST_TRIES = 4;

type ChangesFrom = (latest: ProductDto) => UpdateProductBody | null;

interface UpdateProductVars {
  changes: ChangesFrom | UpdateProductBody;
  organizationId: string;
}

function isOutdated(err: unknown): boolean {
  return err instanceof ApiError && err.status === httpStatus.PRECONDITION_FAILED;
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

    return body.data;
  };

  const sendFromLatest = async (
    organizationId: string,
    changes: ChangesFrom,
    triesLeft = MOST_TRIES,
  ): Promise<ProductDto> => {
    const latest = await readLatest(organizationId);
    const merged = changes(latest);

    if (merged === null) {
      return latest;
    }

    try {
      return await send(organizationId, merged, latest.version);
    } catch (err) {
      if (triesLeft > 1 && isOutdated(err)) {
        return sendFromLatest(organizationId, changes, triesLeft - 1);
      }

      throw err;
    }
  };

  return useMutation<ProductDto, Error, UpdateProductVars>({
    mutationFn: async ({ changes, organizationId }) =>
      typeof changes === "function"
        ? sendFromLatest(organizationId, changes)
        : send(organizationId, changes),
    onSuccess: async (product, { organizationId }) => {
      const queryKey = queryKeys.organizationProduct(organizationId);

      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ProductDto | null>(queryKey, product);
    },
    scope: { id: "product" },
  });
}
