import { createClient, type RpcClient, type RpcFetch } from "@huglead/rpc";
import { clientEnv } from "../env/client";
import { workerEnv } from "./worker-env";

interface ApiServiceBinding {
  fetch: RpcFetch;
}

declare global {
  interface CloudflareEnv {
    API?: ApiServiceBinding;
  }
}

function apiBindingFetch(): RpcFetch | undefined {
  const binding = workerEnv()?.API;

  return binding?.fetch.bind(binding);
}

export function createServerApiClient(cookie?: string | null): RpcClient {
  return createClient(clientEnv.NEXT_PUBLIC_API_URL, {
    cookie: cookie ?? null,
    fetch: apiBindingFetch(),
  });
}
