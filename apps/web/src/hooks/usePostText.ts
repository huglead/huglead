"use client";

import { routes, time, type WrittenNetwork } from "@huglead/shared/constants";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { useEffect, useEffectEvent, useState } from "react";
import { autosaveWait } from "../lib/autosave";
import { CONTENT_NETWORK_NAMES } from "../lib/content-accounts";
import { postHref } from "../lib/post-address";
import { useActiveOrganization } from "../providers/ActiveOrganizationProvider";
import { type Autosave, useAutosave } from "./useAutosave";
import { useSavePostText } from "./useSavePostText";

const RETRY_MS = 5 * time.ONE_SECOND;

export const NOT_SAVED = "Not saved. Trying again.";

export interface PostText extends Pick<Autosave<string>, "area" | "change" | "status" | "value"> {
  isFailing: boolean;
}

export function usePostText(
  { id: postId, versions }: Pick<ContentPostDto, "id" | "versions">,
  network: WrittenNetwork,
): PostText {
  const { id: organizationId, slug } = useActiveOrganization();
  const { mutateAsync: save } = useSavePostText(organizationId);
  const { area, change, retry, status, value } = useAutosave<string>({
    failureText: () => NOT_SAVED,
    page: {
      href: postHref(routes.organizationFreeContent(slug), postId),
      name: `the ${CONTENT_NETWORK_NAMES[network]} post`,
    },
    save: (text) => save({ network, postId, text }),
    savedValue: versions.find((version) => version.network === network)?.text ?? "",
    scope: `content-post:${postId}`,
    waitMs: autosaveWait.text,
  });
  const isFailed = retry !== null;
  const [isFailing, setIsFailing] = useState(false);
  const tryAgain = useEffectEvent(() => retry?.());

  if (isFailing !== isFailed && status !== "saving") {
    setIsFailing(isFailed);
  }

  useEffect(() => {
    if (!isFailed) {
      return undefined;
    }

    const timer = setTimeout(tryAgain, RETRY_MS);
    return () => clearTimeout(timer);
  }, [isFailed]);

  return { area, change, isFailing, status, value };
}
