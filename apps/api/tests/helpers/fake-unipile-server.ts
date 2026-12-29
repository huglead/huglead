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

const PersonSchema = z
  .strictObject({
    distance: z.enum(["FIRST_DEGREE", "OUT_OF_NETWORK", "SECOND_DEGREE", "THIRD_DEGREE"]),
    name: z.string().min(1),
    request: z.enum(["received", "sent"]),
  })
  .partial();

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
  webhookUrl: options["webhook-url"],
});

const LOGIN_PAGE = `<!doctype html>
<html lang="en">
  <title>Unipile</title>
  <form method="post"><button>Log in</button></form>
</html>`;

async function deliver(event: UnipileEvent): Promise<void> {
  try {
    const response = await fetch(options["webhook-url"], {
      method: "POST",
      headers: { "Content-Type": "application/json", "Unipile-Signature": event.signature },
      body: event.body,
    });

    if (!response.ok) {
      throw new Error(`The webhook answered HTTP ${String(response.status)}`);
    }
  } catch (err) {
    console.error(err);
    unipile.miss(event);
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

unipile.app.get("/accounts/:accountId", (c) =>
  c.body(
    null,
    unipile.accounts.has(c.req.param("accountId")) ? httpStatus.NO_CONTENT : httpStatus.NOT_FOUND,
  ),
);

unipile.app.delete("/accounts/:accountId", async (c) => {
  await deliver(unipile.remove(c.req.param("accountId")));
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.post("/accounts/:accountId/status/:status", async (c) => {
  await deliver(unipile.change(c.req.param("accountId"), { status: c.req.param("status") }));
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.post("/emails/next/lost", (c) => {
  unipile.mailboxes.loseNextAnswer(async () => {
    throw new Error("The connection was cut");
  });
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.post("/emails/next/refused", (c) => {
  unipile.mailboxes.refuseNextSend({
    status: httpStatus.UNPROCESSABLE_CONTENT,
    type: "provider/unprocessable_entity",
  });
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.get("/emails/:address", (c) =>
  c.json(unipile.mailboxes.sentTo(c.req.param("address"))),
);

unipile.app.post("/emails/:address/bounce", async (c) => {
  await Promise.all(
    unipile.mailboxes
      .sentTo(c.req.param("address"))
      .map(async (email) => deliver(unipile.bounce(email))),
  );
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.post("/emails/:address/answer", async (c) => {
  const text = await c.req.text();
  await Promise.all(
    unipile.mailboxes
      .sentTo(c.req.param("address"))
      .map(async (email) => deliver(unipile.answer(email, { body_plain: text }))),
  );
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.put("/linkedin/people/:slug", async (c) => {
  unipile.linkedin.join(c.req.param("slug"), PersonSchema.parse(await c.req.json()));
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.get("/linkedin/people/:slug", (c) => {
  const person = unipile.linkedin.personAt(c.req.param("slug"));

  return c.json({
    requests: unipile.linkedin.requests.filter(({ personId }) => personId === person.id).length,
    texts: unipile.linkedin.textsTo(person),
  });
});

unipile.app.post("/linkedin/people/:slug/accept", async (c) => {
  const person = unipile.linkedin.personAt(c.req.param("slug"));
  await Promise.all(
    unipile.linkedin
      .accountsThatKnow(person)
      .map(async (accountId) => deliver(unipile.connect(accountId, person))),
  );
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.post("/linkedin/people/:slug/write", async (c) => {
  const person = unipile.linkedin.personAt(c.req.param("slug"));
  const text = await c.req.text();
  await Promise.all(
    unipile.linkedin
      .accountsThatKnow(person)
      .map(async (accountId) => deliver(unipile.write(accountId, person, text))),
  );
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.post("/linkedin/next/lost", (c) => {
  unipile.linkedin.loseNextAnswer(async () => {
    throw new Error("The connection was cut");
  });
  return c.body(null, httpStatus.NO_CONTENT);
});

unipile.app.post("/linkedin/next/refused", (c) => {
  unipile.linkedin.refuseNext({
    detail: "You have reached the limit for relation requests.",
    status: httpStatus.FORBIDDEN,
    type: "provider/usage_limit_reached",
  });
  return c.body(null, httpStatus.NO_CONTENT);
});

createServer((incoming, outgoing) => {
  const answer = async () => {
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
    await Promise.all(unipile.replays.splice(0).map(deliver));
  };

  answer().catch((err: unknown) => {
    console.error(err);
    outgoing.destroy();
  });
}).listen(port);
