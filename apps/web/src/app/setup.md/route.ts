import { launchStage, time } from "@huglead/shared/constants";
import { setupGuide } from "@huglead/shared/setup-guide";
import { siteBaseUrl } from "../../lib/site-url";

export const dynamic = "force-static";

const MAX_AGE_SECONDS = time.FIVE_MINUTES / time.ONE_SECOND;

export function GET(): Response {
  return new Response(setupGuide(launchStage, siteBaseUrl), {
    headers: {
      "Cache-Control": `public, max-age=${String(MAX_AGE_SECONDS)}`,
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
}
