import type { ProductAnalysisDto, ProductDto } from "@huglead/shared/dtos";
import { LEAD_LIMIT_REACHED } from "./lead-limit";
import type { ProgressLine, ProgressLineState } from "./progress-line";

type WrittenProduct = Pick<
  ProductDto,
  "idealCustomer" | "keywordSuggestions" | "offer" | "targetTitles"
>;

export type CustomerProblem = "failed" | "lead_limit_reached" | "limit_reached" | "not_allowed";

export const customerProblemText: Readonly<Record<CustomerProblem, string>> = {
  failed: "We couldn't work out your ideal customer. Try again, or fill it in yourself.",
  lead_limit_reached: LEAD_LIMIT_REACHED,
  limit_reached: "You've reached today's limit. Fill it in yourself now.",
  not_allowed: "We can't do this for your organization. You can fill it in yourself.",
};

export function customerProblemOf(answer: ProductAnalysisDto | undefined): CustomerProblem {
  switch (answer?.status === "refused" ? answer.reason : null) {
    case "lead_limit_reached":
      return "lead_limit_reached";
    case "limit_reached":
      return "limit_reached";
    case "not_allowed":
      return "not_allowed";
    default:
      return "failed";
  }
}

export function customerLines(product: WrittenProduct | null): ProgressLine[] {
  const isDescribed = product !== null && product.offer !== "" && product.idealCustomer !== "";
  const stateOf = (stored: readonly string[] | undefined): ProgressLineState => {
    if (!isDescribed) {
      return "waiting";
    }

    return stored === undefined || stored.length === 0 ? "active" : "done";
  };

  return [
    { label: "Reading your company profile", state: isDescribed ? "done" : "active" },
    { label: "Choosing job titles and companies", state: stateOf(product?.targetTitles) },
    { label: "Finding keywords and who to skip", state: stateOf(product?.keywordSuggestions) },
  ];
}
