import type { PinnedAgent } from "../../src/lib/web/pinned-agent.js";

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

export function answerImage(url: string, bytes = 3, mediaType = "image/jpeg"): string[] {
  return answerPage(
    url,
    () => new Response(new Uint8Array(bytes), { headers: { "Content-Type": mediaType } }),
  );
}
