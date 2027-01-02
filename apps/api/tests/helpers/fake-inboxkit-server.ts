import { httpStatus } from "@huglead/shared/constants";
import { parseArgs } from "node:util";
import * as z from "zod";
import { FakeInboxkit } from "./fake-inboxkit.js";
import { serveFake } from "./serve-fake.js";

const OptionsSchema = z.object({
  "api-key": z.string().min(1),
  port: z.coerce.number().int().positive(),
  "workspace-id": z.string().min(1),
});

const WalletSchema = z.coerce.number().nonnegative();

const { values } = parseArgs({
  options: {
    "api-key": { type: "string" },
    port: { type: "string" },
    "workspace-id": { type: "string" },
  },
});

const { port, ...options } = OptionsSchema.parse(values);
const inboxkit = new FakeInboxkit({
  apiKey: options["api-key"],
  workspaceId: options["workspace-id"],
});

inboxkit.app.get("/ready", (c) => c.body(null, httpStatus.NO_CONTENT));

inboxkit.app.get("/domains/:name", (c) => {
  const name = c.req.param("name");

  return c.json({
    orders: inboxkit.orders.filter(({ domains }) => domains.some((domain) => domain.name === name))
      .length,
    statuses: [...inboxkit.domains.values()]
      .filter((domain) => domain.name === name)
      .map(({ status }) => status),
  });
});

inboxkit.app.post("/domains/:name/taken", (c) => {
  inboxkit.offers.set(c.req.param("name"), { available: false });
  return c.body(null, httpStatus.NO_CONTENT);
});

inboxkit.app.post("/domains/:name/status/:status", (c) => {
  inboxkit.change(c.req.param("name"), c.req.param("status"));
  return c.body(null, httpStatus.NO_CONTENT);
});

inboxkit.app.post("/orders/next/lost", (c) => {
  inboxkit.loseNextAnswer("register");
  return c.body(null, httpStatus.NO_CONTENT);
});

inboxkit.app.post("/wallet/:dollars", (c) => {
  inboxkit.wallet = WalletSchema.parse(c.req.param("dollars"));
  return c.body(null, httpStatus.NO_CONTENT);
});

serveFake({ app: inboxkit.app, port });
