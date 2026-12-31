"use client";

import { analyticsEvents, authQueryParams, routes } from "@huglead/shared/constants";
import { websiteAddress } from "@huglead/shared/utils";
import { useRouter } from "next/navigation";
import {
  type RefObject,
  type SubmitEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { TO_AUTH_FROM_HERO_FIELD } from "../components/layouts/to-auth.constant";
import { captureAnalyticsEvent } from "../lib/analytics";
import { safeSessionGetItem, safeSessionSetItem } from "../lib/storage";
import { storageKeys } from "../lib/storage-keys";
import { useUrlHash } from "./useUrlHash";

const FIT = "--fit";

type WebsiteProblem = "empty" | "invalid";

interface WebsiteField {
  inputRef: RefObject<HTMLInputElement | null>;
  problem: WebsiteProblem | undefined;
  readTyped: () => void;
  rulerRef: RefObject<HTMLSpanElement | null>;
  slotRef: RefObject<HTMLSpanElement | null>;
  submit: (event: SubmitEvent<HTMLFormElement>) => void;
  typed: string;
}

export const WEBSITE_FIELD_ID = "website";

function fitText(slot: HTMLElement, ruler: HTMLElement): void {
  const room = slot.clientWidth;
  const width = ruler.offsetWidth;

  slot.style.setProperty(FIT, String(width > room ? room / width : 1));
}

export function useWebsiteField(): WebsiteField {
  const router = useRouter();
  const { hash } = useUrlHash();
  const inputRef = useRef<HTMLInputElement>(null);
  const slotRef = useRef<HTMLSpanElement>(null);
  const rulerRef = useRef<HTMLSpanElement>(null);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<WebsiteProblem>();
  const [isLeaving, startLeaving] = useTransition();

  useEffect(() => router.prefetch(routes.signup), [router]);

  useLayoutEffect(() => {
    const input = inputRef.current;

    if (input === null) {
      return;
    }

    if (input.value === "") {
      input.value = safeSessionGetItem(storageKeys.landingWebsite) ?? "";
    }

    setTyped(input.value);
  }, []);

  useEffect(() => {
    if (hash === WEBSITE_FIELD_ID) {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    }
  }, [hash]);

  useLayoutEffect(() => {
    if (typed !== "" && slotRef.current !== null && rulerRef.current !== null) {
      fitText(slotRef.current, rulerRef.current);
    }
  }, [typed]);

  useEffect(() => {
    const slot = slotRef.current;
    const ruler = rulerRef.current;

    if (slot === null || ruler === null) {
      return;
    }

    const observer = new ResizeObserver(() => fitText(slot, ruler));
    observer.observe(slot);
    observer.observe(ruler);

    return () => observer.disconnect();
  }, []);

  const readTyped = () => {
    setTyped(inputRef.current?.value ?? "");
    setProblem(undefined);
  };

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isLeaving) {
      return;
    }

    const text = inputRef.current?.value ?? "";
    const website = websiteAddress(text);

    if (website === null) {
      setProblem(text.trim() === "" ? "empty" : "invalid");
      inputRef.current?.focus();
      return;
    }

    const query = new URLSearchParams({ [authQueryParams.WEBSITE]: website }).toString();
    safeSessionSetItem(storageKeys.landingWebsite, website);
    captureAnalyticsEvent(analyticsEvents.ctaClicked, { cta: "sign_up", location: "landing_hero" });
    startLeaving(() =>
      router.push(`${routes.signup}?${query}`, { transitionTypes: TO_AUTH_FROM_HERO_FIELD }),
    );
  };

  return { inputRef, problem, readTyped, rulerRef, slotRef, submit, typed };
}
