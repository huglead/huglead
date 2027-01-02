import type { Hono } from "hono";
import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";

interface FakeServer {
  afterAnswer?: () => Promise<unknown>;
  app: Hono;
  port: number;
}

export function serveFake({ afterAnswer, app, port }: FakeServer): void {
  const origin = `http://localhost:${String(port)}`;

  createServer((incoming, outgoing) => {
    const answer = async () => {
      const { method = "GET", url = "/" } = incoming;
      const body = await buffer(incoming);
      const response = await app.fetch(
        new Request(new URL(url, origin), {
          method,
          headers: Object.entries(incoming.headers).map(([name, value]) => [name, String(value)]),
          body: body.length === 0 ? undefined : new Uint8Array(body),
        }),
      );

      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(new Uint8Array(await response.arrayBuffer()));
      await afterAnswer?.();
    };

    answer().catch((err: unknown) => {
      console.error(err);
      outgoing.destroy();
    });
  }).listen(port);
}
