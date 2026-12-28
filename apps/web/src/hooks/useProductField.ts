"use client";

import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import type { Autosave } from "./useAutosave";
import { useStoredField, type StoredFieldOptions } from "./useStoredField";
import { useUpdateProduct } from "./useUpdateProduct";

interface ProductFieldOptions<T> extends StoredFieldOptions<T, ProductDto, UpdateProductBody> {
  organizationId: string;
  product: ProductDto;
}

export function useProductField<T>({
  organizationId,
  product,
  ...field
}: Readonly<ProductFieldOptions<T>>): Autosave<T> {
  const { mutateAsync: updateProduct } = useUpdateProduct();

  return useStoredField({
    ...field,
    scope: `product:${organizationId}`,
    stored: product,
    update: (changes) => updateProduct({ changes, organizationId }),
  });
}
