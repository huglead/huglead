import type { AvatarMediaType } from "@huglead/shared/constants";
import type { PinnedAgent } from "../../src/lib/web/pinned-agent.js";
import { imageBytes } from "./image-bytes.js";

const pages = new Map<string, () => Response>();

export function createPageAgent(): PinnedAgent {
  return {
    fetch: async (url) => {
      const answer = pages.get(url);

      if (answer === undefined) {
        throw new TypeError(`Nothing answers at ${url}`);
      }

      return answer();
    },
    pin: () => undefined,
    release: async () => undefined,
  };
}

export function clearPages(): void {
  pages.clear();
}

export function answerPage(url: string, answer: () => Response): string[] {
  const requests: string[] = [];

  pages.set(url, () => {
    requests.push(url);
    return answer();
  });

  return requests;
}

export function answerImage(url: string, mediaType: AvatarMediaType = "image/jpeg"): string[] {
  return answerPage(
    url,
    () => new Response(imageBytes(mediaType), { headers: { "Content-Type": mediaType } }),
  );
}

export function linkedData(type: string, dates: Record<string, Date | string>): string {
  const item = JSON.stringify({ "@context": "https://schema.org", "@type": type, ...dates });
  return `<script type="application/ld+json">${item}</script>`;
}

export function answerHtml(url: string, html: string, type = "text/html"): string[] {
  return answerPage(url, () => new Response(html, { headers: { "Content-Type": type } }));
}
