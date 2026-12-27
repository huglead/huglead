import { FieldSkeleton } from "../forms/FieldSkeleton";

interface OrganizationWebsiteSkeletonProps {
  canManage: boolean;
}

export function OrganizationWebsiteSkeleton({
  canManage,
}: Readonly<OrganizationWebsiteSkeletonProps>) {
  if (!canManage) {
    return <span aria-hidden="true" className="skeleton h-5 w-44 rounded-chip" />;
  }

  return <FieldSkeleton />;
}
