import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { restartInStage, type Stage } from "../support/launch-stage";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("../../src/components/consent/CookieSettingsLink", () => ({
  CookieSettingsLink: () => null,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ prefetch: vi.fn() }),
}));

async function loadBrandedParts(stage: Stage): Promise<Record<string, ReactElement>> {
  restartInStage(stage);
  const { CardPageFrame } = await import("../../src/components/layouts/CardPageFrame");
  const { SiteHeader } = await import("../../src/components/layouts/SiteHeader");
  const { LandingFooter } = await import("../../src/components/landing/LandingFooter");
  const { LandingHeader } = await import("../../src/components/landing/LandingHeader");

  return {
    "the footer of the homepage": createElement(LandingFooter),
    "the header of the homepage": createElement(LandingHeader, { stars: null }),
    "the public header": createElement(SiteHeader, { actions: null, menuActions: null }),
    "the sign-in card": createElement(CardPageFrame, { children: null, step: null }),
  };
}

function htmlOf(part: ReactElement): string {
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() }, part),
  );
}

// Loaded once here, since a busy machine can need longer the first time than a test may take.
await loadBrandedParts("beta");

describe("the beta tag", () => {
  it("stands beside the brand mark and is read once with it", async () => {
    const parts = await loadBrandedParts("beta");

    for (const [name, part] of Object.entries(parts)) {
      const html = htmlOf(part);
      expect(html.match(/>Beta</gu), name).toHaveLength(1);
      expect(html.match(/Huglead, beta/gu), name).toHaveLength(1);
    }
  });

  it("is gone after the beta", async () => {
    const parts = await loadBrandedParts("paid");

    for (const [name, part] of Object.entries(parts)) {
      const html = htmlOf(part);
      expect(html, name).toMatch(/Huglead/u);
      expect(html, name).not.toMatch(/beta/iu);
    }
  });
});
