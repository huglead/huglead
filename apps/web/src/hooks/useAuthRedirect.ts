"use client";

import { postSignInPath, returnPathFromQuery } from "@huglead/shared/utils";
import { useSearchParams } from "next/navigation";

interface AuthRedirect {
  prefillEmail: string | null;
  redirectTo: string;
  returnPath: string | null;
}

export function useAuthRedirect(): AuthRedirect {
  const searchParams = useSearchParams();
  const email = searchParams.get("email");
  const returnPath = returnPathFromQuery(searchParams);

  return {
    prefillEmail: email !== null && email.length > 0 ? email : null,
    redirectTo: postSignInPath(returnPath),
    returnPath,
  };
}
