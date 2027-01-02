"use client";

import type { ProductDto } from "@huglead/shared/dtos";
import type { ReactNode } from "react";
import { useOrganizationProduct } from "../../../hooks/useOrganizationProduct";
import { useHasUnsavedEdits } from "../../../hooks/useUnsavedChanges";
import { canManageOrganization } from "../../../lib/organization-permissions";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { ProductBuildingState } from "./ProductBuildingState";
import { ProductMissingEmptyState } from "./ProductMissingEmptyState";
import { SetupDelayed } from "./SetupDelayed";

export interface ProductSection {
  canManage: boolean;
  isLapsed: boolean;
  organizationId: string;
  product: ProductDto;
}

interface ProductGateProps {
  children: (section: ProductSection) => ReactNode;
  frame: (content: ReactNode) => ReactNode;
  skeleton: ReactNode;
}

export function ProductGate({ children, frame, skeleton }: Readonly<ProductGateProps>) {
  const { accessState, id, slug, viewerRole } = useActiveOrganization();
  const {
    data: product,
    isPending,
    refetch,
  } = useOrganizationProduct(id, { followsChanges: true });
  const hasUnsavedEdits = useHasUnsavedEdits();

  if (isPending) {
    return skeleton;
  }

  if (product === undefined) {
    return frame(
      <LoadErrorRetry message="We couldn't load this page." onRetry={() => void refetch()} />,
    );
  }

  if (product === null) {
    return frame(<ProductMissingEmptyState organizationSlug={slug} />);
  }

  if (product.status === "building" && !hasUnsavedEdits) {
    return frame(product.isSetupDelayed ? <SetupDelayed as="page" /> : <ProductBuildingState />);
  }

  return children({
    canManage: canManageOrganization(viewerRole),
    isLapsed: accessState !== "normal",
    organizationId: id,
    product,
  });
}
