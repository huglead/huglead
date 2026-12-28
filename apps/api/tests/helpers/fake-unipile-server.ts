import { httpStatus } from "@huglead/shared/constants";
import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";
import { parseArgs } from "node:util";
import * as z from "zod";
import { FakeUnipile, type UnipileEvent } from "./fake-unipile.js";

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
const unipile = new FakeUnipile({
  apiKey: options["api-key"],
  loginOrigin: origin,
  webhookSecret: options["webhook-secret"],
});

const LOGIN_PAGE = `<!doctype html>
<html lang="en">
  <title>Unipile</title>
  <form method="post"><button>Log in</button></form>
</html>`;

async function deliver({ body, signature }: UnipileEvent): Promise<void> {
  const response = await fetch(options["webhook-url"], {
    method: "POST",
    headers: { "Content-Type": "application/json", "Unipile-Signature": signature },
    body,
  });

  if (!response.ok) {
    throw new Error(`The webhook answered HTTP ${String(response.status)}`);
  }
}

unipile.app.get("/ready", (c) => c.body(null, httpStatus.NO_CONTENT));
unipile.app.get("/login/:id", (c) => c.html(LOGIN_PAGE));

unipile.app.post("/login/:id", async (c) => {
  const link = `${origin}${c.req.path}`;
  const error = c.req.query("error");

  if (error !== undefined) {
    return c.redirect(unipile.failLogin(link, error), httpStatus.SEE_OTHER);
  }

  const { event, returnUrl } = unipile.logIn(link);
  await deliver(event);
  return c.redirect(returnUrl, httpStatus.SEE_OTHER);
});

unipile.app.post("/accounts/:accountId/status/:status", async (c) => {
  await deliver(unipile.change(c.req.param("accountId"), { status: c.req.param("status") }));
  return c.body(null, httpStatus.NO_CONTENT);
});

createServer((incoming, outgoing) => {
  void (async () => {
    const { method = "GET", url = "/" } = incoming;
    const body = await buffer(incoming);
    const response = await unipile.app.fetch(
      new Request(new URL(url, origin), {
        method,
        headers: Object.entries(incoming.headers).map(([name, value]) => [name, String(value)]),
        body: body.length === 0 ? undefined : new Uint8Array(body),
      }),
    );

    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(new Uint8Array(await response.arrayBuffer()));
  })();
}).listen(port);
