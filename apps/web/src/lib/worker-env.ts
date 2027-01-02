import { getCloudflareContext } from "@opennextjs/cloudflare";

const WORKERS_USER_AGENT = "Cloudflare-Workers";

export function workerEnv(): CloudflareEnv | undefined {
  return navigator.userAgent === WORKERS_USER_AGENT ? getCloudflareContext().env : undefined;
}
