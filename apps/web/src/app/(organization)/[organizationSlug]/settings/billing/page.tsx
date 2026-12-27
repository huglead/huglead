import { launchStage, routes } from "@huglead/shared/constants";
import { redirect } from "next/navigation";
import { BillingPage } from "../../../../../components/organizations/billing/BillingPage";

export default async function OrganizationBilling({
  params,
}: PageProps<"/[organizationSlug]/settings/billing">) {
  if (launchStage === "beta") {
    const { organizationSlug } = await params;
    redirect(routes.organizationHome(organizationSlug));
  }

  return <BillingPage />;
}
