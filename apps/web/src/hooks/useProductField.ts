"use client";

import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import { getErrorMessage } from "../lib/api-response";
import { useAutosave, type Autosave, type UseAutosaveInput } from "./useAutosave";
import { SAVE_FAILED_TEXTS } from "./useProductForm";
import { useUpdateProduct } from "./useUpdateProduct";

// A list passes its `merge` from `productListMerges`, and then keeps what others add to it.
interface ProductFieldOptions<T> extends Pick<
  UseAutosaveInput<T>,
  "merge" | "page" | "validate" | "waitMs"
> {
  failedText: string;
  organizationId: string;
  product: ProductDto;
  read: (product: ProductDto) => T;
  toChanges: (value: T) => UpdateProductBody;
}

export function useProductField<T>({
  failedText,
  merge,
  organizationId,
  page,
  product,
  read,
  toChanges,
  validate,
  waitMs,
}: Readonly<ProductFieldOptions<T>>): Autosave<T> {
  const { mutateAsync: updateProduct } = useUpdateProduct();

  return useAutosave<T>({
    failureText: (err) => getErrorMessage(err, failedText, SAVE_FAILED_TEXTS),
    merge,
    page,
    save: async (value, toStore) => {
      const mergedChanges = (latest: ProductDto) => {
        const stored = toStore(read(latest));
        return stored === null ? null : toChanges(stored);
      };
      const changes = merge === undefined ? toChanges(value) : mergedChanges;

      return read(await updateProduct({ changes, organizationId }));
    },
    savedValue: read(product),
    scope: `product:${organizationId}`,
    validate,
    waitMs,
  });
}
