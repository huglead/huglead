import { httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";
import { parseArgs } from "node:util";
import * as z from "zod";
import { type AdaptlyPostEvent, FakeAdaptlyPost } from "./fake-adaptlypost.js";

const OptionsSchema = z.object({
  "api-key": z.string().min(1),
  port: z.coerce.number().int().positive(),
  "webhook-secret": z.string().min(1),
  "webhook-url": z.url(),
});

const { values } = parseArgs({
  options: {
    "api-key": { type: "string" },
    port: { type: "string" },
    "webhook-secret": { type: "string" },
    "webhook-url": { type: "string" },
  },
});

const { port, ...options } = OptionsSchema.parse(values);
const origin = `http://localhost:${String(port)}`;
const adaptlyPost = new FakeAdaptlyPost({
  apiKey: options["api-key"],
  loginOrigin: origin,
  webhookSecret: options["webhook-secret"],
});

const LOGIN_PATH = "/auth/connect/:token/:platform/start";
const LOGIN_PAGE = `<!doctype html>
<html lang="en">
  <title>AdaptlyPost</title>
  <form method="post"><button>Log in</button></form>
</html>`;

async function deliver({ body, signature, timestamp }: AdaptlyPostEvent): Promise<void> {
  const response = await fetch(options["webhook-url"], {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-adaptly-signature": signature,
      "x-adaptly-timestamp": timestamp,
    },
    body,
  });

  if (!response.ok) {
    throw new Error(`The webhook answered HTTP ${String(response.status)}`);
  }
}

function publishForever(): void {
  setTimeout(() => {
    Promise.all(adaptlyPost.finishPosts().map(deliver))
      .catch((err: unknown) => console.error(err))
      .finally(publishForever);
  }, time.ONE_SECOND);
}

adaptlyPost.app.get("/ready", (c) => c.body(null, httpStatus.NO_CONTENT));
adaptlyPost.app.get(LOGIN_PATH, (c) => c.html(LOGIN_PAGE));
adaptlyPost.app.post(LOGIN_PATH, (c) => {
  const profile = { username: `ada-${randomUUID()}` };
  const { returnUrl } = adaptlyPost.logIn(`${origin}${c.req.path}`, profile);

  return c.redirect(returnUrl, httpStatus.SEE_OTHER);
});
adaptlyPost.app.get("/live", (c) => c.json(adaptlyPost.posts.live));

createServer((incoming, outgoing) => {
  const answer = async () => {
    const { method = "GET", url = "/" } = incoming;
    const body = await buffer(incoming);
    const response = await adaptlyPost.app.fetch(
      new Request(new URL(url, origin), {
        method,
        headers: Object.entries(incoming.headers).map(([name, value]) => [name, String(value)]),
        body: body.length === 0 ? undefined : new Uint8Array(body),
      }),
    );

    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(new Uint8Array(await response.arrayBuffer()));
  };

  answer().catch((err: unknown) => {
    console.error(err);
    outgoing.destroy();
  });
}).listen(port);

publishForever();
