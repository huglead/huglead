import { vi } from "vitest";

export type FetchRoute = (request: Request) => Promise<Response>;

const routes = new Map<string, FetchRoute>();
const addressRoutes = new Map<string, FetchRoute>();
const originRoutes = new Map<string, FetchRoute>();

export function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") {
    return input;
  }

  if (input instanceof URL) {
    return input.href;
  }

  return input.url;
}

export function installFetchRoutes(): void {
  const realFetch = globalThis.fetch;

  routes.clear();
  addressRoutes.clear();
  originRoutes.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = urlOf(input);
      const [address = ""] = url.split("?", 1);
      const route =
        routes.get(url) ??
        addressRoutes.get(address) ??
        originRoutes.get(URL.parse(url)?.origin ?? "");

      if (route === undefined) {
        return realFetch(input, init);
      }

      return route(new Request(input, init));
    }),
  );
}

export function routeFetch(url: string, route: FetchRoute): void {
  routes.set(url, route);
}

export function routeAddress(address: string, route: FetchRoute): void {
  addressRoutes.set(address, route);
}

export function routeOrigin(origin: string, route: FetchRoute): void {
  originRoutes.set(origin, route);
}

export function answerFetch(url: string, answer: () => Response): Request[] {
  const requests: Request[] = [];

  routeFetch(url, async (request) => {
    requests.push(request);
    return answer();
  });

  return requests;
}

export function fetchRouteFor(url: string): FetchRoute | undefined {
  return routes.get(url);
}
