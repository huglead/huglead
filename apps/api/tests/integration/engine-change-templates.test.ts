import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import type { ToolResult } from "../../src/engine/tools/define-tool.js";
import { addCampaign } from "../helpers/campaign-product.js";
import { durableObjectCalls, failNextSend, sentJobs } from "../helpers/cloudflare-workers.js";
import type { LeadSeed } from "../helpers/engine-leads.js";
import type { Subscriber } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { serveWriter, writes } from "../helpers/lead-writer.js";
import { toolCaller } from "../helpers/tool-caller.js";

const { OPENROUTER_KEY, mockReportError, mockReportMessage, mockSleep } = vi.hoisted(() => {
  const key = "openrouter-test-key";
  process.env.OPENROUTER_API_KEY = key;

  return {
    OPENROUTER_KEY: key,
    mockReportError: vi.fn(),
    mockReportMessage: vi.fn(),
    mockSleep: vi.fn<(ms: number) => Promise<void>>(),
  };
});

vi.mock("node:timers/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:timers/promises")>()),
  setTimeout: mockSleep,
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

const { prisma, repositories } = await import("@huglead/db");
const { env } = await import("../../src/env.js");
const { requestDraft } = await import("../../src/engine/drafting/draft-request.js");
const { countHit } = await import("../../src/engine/preview/daily-counts.js");
const { getTemplatesTool } = await import("../../src/engine/tools/get-templates.tool.js");
const { updateTemplateTool } = await import("../../src/engine/tools/update-template.tool.js");
const { resetEngine, seedSubscriber } = await import("../helpers/engine-source.js");
const { deliverDraft, openAndDraft, seedLead, seedTemplates, storedLead, TEMPLATES, written } =
  await import("../helpers/engine-leads.js");

const NEW_TEXT = "{signal}? {offer}. A yes is enough.";
const NEW_REPLY = "Chasing invoices again? We remind late payers. A yes is enough.";
const OLD_MESSAGES = { reply: written("Old reply"), direct: written("Old direct") };
const READY = { status: "ready", channel: "reply", messages: OLD_MESSAGES } as const;
const ShownTemplateSchema = z.object({ version: z.string() });
const ShownTemplatesSchema = z.object({
  products: z.tuple([z.object({ templates: z.tuple([ShownTemplateSchema], z.unknown()) })]),
});
const SavedTemplateSchema = z.object({ template: ShownTemplateSchema });
const NOT_FOUND = { code: "not_found", message: expect.stringContaining("get_product") };

async function getTemplates(
  { organizationId }: Subscriber,
  input: object = {},
): Promise<ToolResult> {
  return getTemplatesTool.call(toolCaller(organizationId), input);
}

async function updateTemplate(
  { id, organizationId }: Subscriber,
  input: object = { text: NEW_TEXT },
): Promise<ToolResult> {
  return updateTemplateTool.call(toolCaller(organizationId), {
    product_id: id,
    channel: "reply",
    ...input,
  });
}

async function seedProduct(): Promise<Subscriber> {
  const product = await seedSubscriber("acme");
  await seedTemplates(product);

  return product;
}

async function seedReadyLead(product: Subscriber, topScore: number, seed: LeadSeed = {}) {
  return seedLead(product, { ...seed, lead: { ...READY, topScore, ...seed.lead } });
}

async function shownTemplate(product: Subscriber) {
  const { products } = ShownTemplatesSchema.parse(await getTemplates(product));
  return products[0].templates[0];
}

async function replyTemplateOf({ campaignId }: Subscriber) {
  const templates = await repositories.messageTemplate.listByCampaignId(campaignId);
  return templates.find(({ channel }) => channel === "reply");
}

async function changeReplyTemplate({ campaignId }: Subscriber, version: number): Promise<void> {
  await repositories.messageTemplate.updateIfVersion({
    campaignId,
    channel: "reply",
    instructions: "Changed meanwhile.",
    text: TEMPLATES.reply.text,
    version,
  });
}

async function runDraftJobs(): Promise<void> {
  for (const job of sentJobs.splice(0)) {
    if (job.type === "lead.draft") {
      await deliverDraft(job.leadId);
    }
  }
}

function writesReply(text: string) {
  return writes([{ channel: "reply", text }]);
}

beforeEach(async () => {
  env.OPENROUTER_API_KEY = OPENROUTER_KEY;
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  mockSleep.mockReset().mockImplementation(runDraftJobs);
  installFetchRoutes();
  await resetEngine();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("get_templates on D1 (integration)", () => {
  it("gives the product's templates in order, the placeholders and the limits", async () => {
    const product = await seedProduct();
    await changeReplyTemplate(product, 1);
    await seedTemplates(await seedSubscriber("rival"));
    const template = (channel: "direct" | "email") => ({
      channel,
      ...TEMPLATES[channel],
      version: expect.any(String),
      in_use: false,
    });

    await expect(getTemplates(product)).resolves.toEqual({
      status: "found",
      products: [
        {
          product_id: product.id,
          name: "acme",
          own_template: null,
          templates: [
            {
              channel: "reply",
              text: TEMPLATES.reply.text,
              instructions: "Changed meanwhile.",
              version: expect.any(String),
              in_use: true,
            },
            template("direct"),
            template("email"),
          ],
        },
      ],
      placeholders: {
        first_name: expect.any(String),
        signal: expect.any(String),
        offer: expect.any(String),
      },
      limits: { text: { reply: 1000, direct: 1000, email: 2000 }, instructions: 1000 },
      next_step: expect.stringMatching(
        /^Show the founder the template.*update_template\..*`in_use` is false/,
      ),
    });
  });

  it("says that a product without templates is still being read", async () => {
    const product = await seedSubscriber("acme");

    const answer = await getTemplates(product);

    expect(answer.products).toEqual([
      { product_id: product.id, name: "acme", own_template: null, templates: [] },
    ]);
    expect(answer.next_step).toMatch(/still being read.*get_product/);
    expect(answer.next_step).not.toContain("update_template");
  });

  it("asks for a website without a product, and does not find another organization's", async () => {
    const product = await seedProduct();
    const bare = await seedSubscriber("bare");
    await prisma.product.delete({ where: { id: bare.id } });

    await expect(getTemplates(bare)).resolves.toEqual({
      status: "no_product",
      next_step: expect.stringContaining("set_product"),
    });
    await expect(getTemplates(bare, { product_id: product.id })).rejects.toMatchObject(NOT_FOUND);
    await expect(getTemplates(bare, { product_id: "unknown" })).rejects.toMatchObject(NOT_FOUND);
  });
});

describe("update_template on D1 (integration)", () => {
  it("changes the field given, and writes nothing but the preview of the best lead", async () => {
    const product = await seedProduct();
    const best = await seedReadyLead(product, 91);
    const others = [
      await seedReadyLead(product, 85),
      await seedReadyLead(product, 99, { lead: { status: "contacted", sentText: "Sent as is" } }),
      await seedReadyLead(product, 98, { lead: { status: "rejected" } }),
      await seedLead(product),
    ];
    const calls = serveWriter(writesReply(NEW_REPLY));

    await expect(updateTemplate(product, { instructions: "Dry humor." })).resolves.toEqual({
      status: "updated",
      product_id: product.id,
      template: {
        channel: "reply",
        text: "",
        instructions: "Dry humor.",
        version: expect.any(String),
        in_use: true,
      },
      preview: {
        lead_id: best.id,
        channel: "reply",
        send_to: best.topSignal?.url,
        subject: null,
        text: NEW_REPLY,
      },
      next_step: expect.stringMatching(/Show the founder the preview.*opened next/),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.input.channels).toMatchObject([
      { channel: "reply", template: null, instructions: "Dry humor.", max_length: 1000 },
    ]);
    await expect(replyTemplateOf(product)).resolves.toMatchObject({
      text: "",
      instructions: "Dry humor.",
      version: 2,
    });
    await expect(storedLead(best.id)).resolves.toMatchObject({
      messages: { reply: written(NEW_REPLY, null, 2), direct: OLD_MESSAGES.direct },
    });
    expect(sentJobs).toEqual([]);

    for (const lead of others) {
      await expect(storedLead(lead.id)).resolves.toEqual(lead);
    }
  });

  it("changes one campaign's template, previews it on one of its leads, and leaves the other campaign alone", async () => {
    const first = await seedProduct();
    const second = await addCampaign(first);
    const ofFirst = await seedReadyLead(first, 95);
    const [best, next] = [await seedReadyLead(second, 80), await seedReadyLead(second, 70)];
    serveWriter(writesReply(NEW_REPLY));

    await expect(
      updateTemplate(first, { campaign_id: second.campaignId, text: NEW_TEXT }),
    ).resolves.toMatchObject({
      status: "updated",
      product_id: first.id,
      campaign: { campaign_id: second.campaignId, name: second.rows.campaign.name },
      template: { text: NEW_TEXT },
      preview: { lead_id: best.id, text: NEW_REPLY },
      next_step: expect.stringContaining("Only the leads of this campaign"),
    });

    await expect(replyTemplateOf(first)).resolves.toMatchObject({ ...TEMPLATES.reply, version: 1 });
    await requestDraft(ofFirst);
    expect(sentJobs).toEqual([]);
    await expect(storedLead(ofFirst.id)).resolves.toEqual(ofFirst);
    await requestDraft(next);
    expect(sentJobs).toEqual([{ type: "lead.draft", leadId: next.id }]);
  });

  it("changes a template next to a campaign that writes with the founder's own", async () => {
    const first = await seedProduct();
    const second = await addCampaign(first);
    const own = "Do clients pay you late?";
    await repositories.messageTemplate.saveFixedText(first.campaignId, { fixedText: own });
    await repositories.campaign.saveMessageMode(first.campaignId, "template");

    await expect(
      updateTemplate(first, { campaign_id: first.campaignId, text: NEW_TEXT }),
    ).resolves.toMatchObject({
      status: "own_template_in_use",
      campaign: { campaign_id: first.campaignId },
    });
    await expect(
      updateTemplate(first, { campaign_id: second.campaignId, text: NEW_TEXT }),
    ).resolves.toMatchObject({ status: "updated" });
    await expect(getTemplates(first, { campaign_id: second.campaignId })).resolves.toMatchObject({
      products: [
        {
          campaign: { campaign_id: second.campaignId },
          own_template: null,
          templates: [{ channel: "reply", text: NEW_TEXT }, TEMPLATES.direct, TEMPLATES.email],
        },
      ],
    });
  });

  it("keeps both messages when two templates change at the same time", async () => {
    const product = await seedProduct();
    const lead = await seedReadyLead(product, 90);
    const direct = "Hi, still chasing invoices? A yes is enough.";
    serveWriter(
      async () => {
        await updateTemplate(product, { channel: "direct", text: NEW_TEXT });
        return writesReply(NEW_REPLY)();
      },
      writes([{ channel: "direct", text: direct }]),
    );

    await updateTemplate(product);

    await expect(storedLead(lead.id)).resolves.toMatchObject({
      status: "ready",
      channel: "reply",
      messages: {
        reply: written(NEW_REPLY, null, 2),
        direct: written(direct, null, 2),
      },
    });
  });

  it("puts the suggested template in use when the founder wants it as it is", async () => {
    const product = await seedProduct();
    await seedReadyLead(product, 90);
    const calls = serveWriter(writesReply(NEW_REPLY));

    await expect(updateTemplate(product, TEMPLATES.reply)).resolves.toMatchObject({
      template: { ...TEMPLATES.reply, in_use: true },
      preview: { text: NEW_REPLY },
    });
    expect(calls[0]?.input.channels).toMatchObject([
      { template: TEMPLATES.reply.text, instructions: TEMPLATES.reply.instructions },
    ]);
  });

  it("writes freely again once the founder clears the only thing they set", async () => {
    const product = await seedProduct();
    await seedReadyLead(product, 90);
    const calls = serveWriter(writesReply(NEW_REPLY), writesReply(NEW_REPLY));
    await expect(updateTemplate(product, { instructions: "" })).resolves.toMatchObject({
      template: { ...TEMPLATES.reply, in_use: false },
    });
    await expect(replyTemplateOf(product)).resolves.toMatchObject({ version: 1 });
    expect(calls).toEqual([]);

    await updateTemplate(product, { instructions: "Dry humor." });
    await expect(updateTemplate(product, { instructions: "" })).resolves.toMatchObject({
      template: { text: "", instructions: "", in_use: false },
    });

    expect(calls[1]?.input.channels).toMatchObject([
      { template: null, instructions: null, max_length: 400 },
    ]);
  });

  it("previews the best lead the channel can reach", async () => {
    const product = await seedProduct();
    await seedReadyLead(product, 95);
    const reachable = await seedReadyLead(product, 75, {
      lead: { messages: { ...OLD_MESSAGES, email: written("Old email", "Old") } },
      person: { email: "robin@orbit.example" },
    });
    serveWriter(writes([{ channel: "email", subject: "Late payers", text: "Hi Robin" }]));

    await expect(
      updateTemplate(product, { channel: "email", text: NEW_TEXT, instructions: "" }),
    ).resolves.toMatchObject({
      template: { channel: "email", text: NEW_TEXT, instructions: "" },
      preview: {
        lead_id: reachable.id,
        channel: "email",
        send_to: "robin@orbit.example",
        subject: "Late payers",
        text: "Hi Robin",
      },
    });
  });

  it("previews the next lead once the best one is used up, and leaves it a draft for whoever opens it", async () => {
    const product = await seedProduct();
    const best = await seedReadyLead(product, 90);
    const second = await seedReadyLead(product, 80);
    const texts = ["One", "Two", "Three", "Four", "Five", "Six"];
    serveWriter(...texts.map((text) => writesReply(text)));
    const previewed: unknown[] = [];

    for (const text of texts) {
      const { preview } = await updateTemplate(product, { instructions: text });
      previewed.push(preview);
    }

    expect(previewed).toMatchObject(
      texts.map((text, index) => ({ lead_id: index < 4 ? best.id : second.id, text })),
    );
    await expect(storedLead(best.id)).resolves.toMatchObject({
      draftFailedAt: null,
      draftRequestedAt: null,
      messages: { reply: written("Four", null, 5) },
    });

    await requestDraft(await storedLead(best.id));
    expect(sentJobs).toEqual([{ type: "lead.draft", leadId: best.id }]);
  });

  it("saves the template for the next leads when there is none to preview", async () => {
    const product = await seedProduct();
    await seedLead(product);

    await expect(updateTemplate(product)).resolves.toEqual({
      status: "updated",
      product_id: product.id,
      template: {
        channel: "reply",
        text: NEW_TEXT,
        instructions: "",
        version: expect.any(String),
        in_use: true,
      },
      preview: null,
      next_step: expect.stringContaining("no preview for now"),
    });
    expect(sentJobs).toEqual([]);
  });

  it("lets a link of the template into a message, and no other", async () => {
    const product = await seedProduct();
    const best = await seedReadyLead(product, 90);
    const second = await seedReadyLead(product, 80);
    const withLink = "Late payers? Our tool is at acme.example/demo.";
    const foreignLink = writesReply("Late payers? See evil.example first.");
    serveWriter(
      writes([{ channel: "reply", text: withLink, disclosure: "Our tool" }]),
      foreignLink,
      foreignLink,
    );

    await expect(
      updateTemplate(product, { text: "{signal}? See acme.example/demo first." }),
    ).resolves.toMatchObject({ preview: { lead_id: best.id, text: withLink } });
    await openAndDraft(second.id);

    await expect(storedLead(second.id)).resolves.toMatchObject({ messages: OLD_MESSAGES });
  });

  it("answers after 15 seconds while the message is still being written", async () => {
    const product = await seedProduct();
    const lead = await seedReadyLead(product, 90);
    mockSleep.mockReset().mockResolvedValue();

    await expect(updateTemplate(product)).resolves.toEqual({
      status: "working",
      check_again_in_seconds: 15,
      product_id: product.id,
      template: {
        channel: "reply",
        text: NEW_TEXT,
        instructions: "",
        version: expect.any(String),
        in_use: true,
      },
      preview: null,
      preview_lead_id: lead.id,
      next_step: expect.stringMatching(/get_lead with the preview_lead_id.*opened next/),
    });

    expect(mockSleep.mock.calls.reduce((waitedMs, [ms]) => waitedMs + ms, 0)).toBe(15_000);
    expect(sentJobs).toEqual([{ type: "lead.draft", leadId: lead.id }]);
  });

  it("still saves the template when its preview cannot be written", async () => {
    const product = await seedProduct();
    await seedReadyLead(product, 90, { lead: { messages: {}, channel: null } });
    env.OPENROUTER_API_KEY = undefined;

    for (const text of [NEW_TEXT, "{offer}"]) {
      await expect(updateTemplate(product, { text })).resolves.toMatchObject({
        status: "updated",
        preview: null,
        template: { text },
        next_step: expect.stringContaining("no preview for now"),
      });
      await expect(replyTemplateOf(product)).resolves.toMatchObject({ text });
    }

    expect(mockReportError).not.toHaveBeenCalled();
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
      extra: { missing: ["OPENROUTER_API_KEY"] },
    });
  });

  it("shows no preview of a lead contacted while its message was written", async () => {
    const product = await seedProduct();
    const lead = await seedReadyLead(product, 90);
    serveWriter(async () => {
      await repositories.lead.update(lead.id, { status: "contacted", sentText: "Old reply" });
      return writesReply(NEW_REPLY)();
    });

    await expect(updateTemplate(product)).resolves.toMatchObject({
      status: "updated",
      preview: null,
    });
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      status: "contacted",
      messages: OLD_MESSAGES,
      sentText: "Old reply",
    });
  });

  it("leaves a lead on the newest template when it changes during the preview", async () => {
    const product = await seedProduct();
    const lead = await seedReadyLead(product, 90);
    serveWriter(async () => {
      await changeReplyTemplate(product, 2);
      return writesReply(NEW_REPLY)();
    }, writesReply("The newest reply"));

    await expect(updateTemplate(product)).resolves.toMatchObject({
      template: { text: NEW_TEXT },
      preview: { text: "The newest reply" },
    });

    await expect(storedLead(lead.id)).resolves.toMatchObject({
      messages: { reply: written("The newest reply", null, 3) },
    });
  });

  it("writes the preview that a failed first call missed, and costs nothing when repeated", async () => {
    const product = await seedProduct();
    const best = await seedReadyLead(product, 90);
    const calls = serveWriter(writesReply(NEW_REPLY));
    failNextSend(new Error("queue unavailable"));

    await expect(updateTemplate(product)).rejects.toThrow("queue unavailable");

    for (let call = 0; call < 2; call += 1) {
      await expect(updateTemplate(product)).resolves.toMatchObject({
        status: "updated",
        preview: { lead_id: best.id, text: NEW_REPLY },
      });
    }

    await expect(replyTemplateOf(product)).resolves.toMatchObject({ version: 2 });
    expect(calls).toHaveLength(1);
  });

  it("keeps a change that lands at the same moment, and gives up when it never fits", async () => {
    const product = await seedProduct();
    const { messageTemplate } = repositories;
    const update = messageTemplate.updateIfVersion.bind(messageTemplate);
    const write = vi.spyOn(messageTemplate, "updateIfVersion");
    write.mockImplementationOnce(async (input) => {
      await update({ ...input, text: TEMPLATES.reply.text, instructions: "Changed meanwhile." });
      return update(input);
    });

    await expect(updateTemplate(product)).resolves.toMatchObject({
      template: { text: NEW_TEXT, instructions: "Changed meanwhile." },
    });
    await expect(replyTemplateOf(product)).resolves.toMatchObject({
      text: NEW_TEXT,
      instructions: "Changed meanwhile.",
      version: 3,
    });

    write.mockClear();
    write.mockResolvedValue(false);
    await expect(updateTemplate(product, { text: "{offer}" })).rejects.toThrow("kept changing");
    expect(write).toHaveBeenCalledTimes(3);
  });

  it("changes nothing and pays for no preview when someone changed the template since", async () => {
    const product = await seedProduct();
    await seedReadyLead(product, 90);
    const calls = serveWriter(writesReply(NEW_REPLY));
    const { version } = await shownTemplate(product);
    await updateTemplate(product, { text: "{offer}", version });
    const current = await replyTemplateOf(product);
    const paid = calls.length;
    const spent = durableObjectCalls.length;

    for (const outdated of [version, "of-something-else", null, 2, "2"]) {
      await expect(updateTemplate(product, { text: NEW_TEXT, version: outdated })).resolves.toEqual(
        {
          status: "changed_meanwhile",
          product_id: product.id,
          template: {
            channel: "reply",
            text: "{offer}",
            instructions: "",
            version: expect.any(String),
            in_use: true,
          },
          next_step: expect.stringMatching(
            /^Nothing was changed.*as it is now.*again on top.*`version`/u,
          ),
        },
      );
    }

    await expect(replyTemplateOf(product)).resolves.toEqual(current);
    expect(calls).toHaveLength(paid);
    expect(durableObjectCalls).toHaveLength(spent);
    expect(sentJobs).toEqual([]);
  });

  it("goes on from the version of every answer that shows a template", async () => {
    const product = await seedProduct();
    let { version } = await shownTemplate(product);

    for (const instructions of ["Dry humor.", "Drier humor."]) {
      const answer = await updateTemplate(product, { instructions, version });
      expect(answer).toMatchObject({ status: "updated", template: { instructions } });
      ({ version } = SavedTemplateSchema.parse(answer).template);
      await expect(shownTemplate(product)).resolves.toEqual({ version });
    }

    const refused = await updateTemplate(product, { text: NEW_TEXT, version: "of-something-else" });
    expect(refused).toMatchObject({ status: "changed_meanwhile", template: { version } });
  });

  it("refuses the version of another campaign's or channel's template that was changed as often", async () => {
    const first = await seedProduct();
    const second = await addCampaign(first);
    const mine = { campaign_id: first.campaignId };
    const others = [
      { campaign_id: second.campaignId, channel: "reply" },
      { ...mine, channel: "direct" },
    ];

    for (const other of others) {
      await updateTemplate(first, { ...other, text: "{offer}" });
    }

    const saved = await updateTemplate(first, { ...mine, text: NEW_TEXT });
    const { version } = SavedTemplateSchema.parse(saved).template;

    for (const other of others) {
      await expect(
        updateTemplate(first, { ...other, text: NEW_TEXT, version }),
      ).resolves.toMatchObject({
        status: "changed_meanwhile",
        template: { channel: other.channel, text: "{offer}" },
      });
    }

    await expect(replyTemplateOf(second)).resolves.toMatchObject({ text: "{offer}", version: 2 });
  });

  it("keeps a change that lands while an assistant's own with a version is stored", async () => {
    const product = await seedProduct();
    const { version } = await shownTemplate(product);
    const { messageTemplate } = repositories;
    const update = messageTemplate.updateIfVersion.bind(messageTemplate);
    vi.spyOn(messageTemplate, "updateIfVersion").mockImplementationOnce(async (input) => {
      await update({ ...input, text: "{offer}" });
      return update(input);
    });

    await expect(updateTemplate(product, { text: NEW_TEXT, version })).resolves.toMatchObject({
      status: "changed_meanwhile",
      template: { text: "{offer}" },
    });
    await expect(replyTemplateOf(product)).resolves.toMatchObject({ text: "{offer}", version: 2 });
  });

  it("changes nothing when the input is unusable", async () => {
    const product = await seedProduct();
    await seedReadyLead(product, 90);
    const allowed = /\{first_name\}, \{signal\}, \{offer\}/;

    for (const [input, message] of [
      [{}, /text.*instructions/],
      [{ text: " \u200B " }, /1 to 1000/],
      [{ text: "x".repeat(1001) }, /1 to 1000/],
      [{ channel: "email", text: "x".repeat(2001) }, /1 to 2000/],
      [{ text: NEW_TEXT, instructions: "x".repeat(1001) }, /at most 1000/],
      [{ text: "Hi {last_name}" }, allowed],
      [{ text: "Hi {first_name}}" }, allowed],
      [{ text: "Hi {off{signal}er}" }, allowed],
    ] as const) {
      await expect(updateTemplate(product, input)).rejects.toMatchObject({
        code: "invalid_input",
        message: expect.stringMatching(message),
      });
    }

    const templates = await repositories.messageTemplate.listByCampaignId(product.campaignId);
    expect(templates.map(({ version }) => version)).toEqual([1, 1, 1]);
    expect(sentJobs).toEqual([]);
  });

  it("takes text and instructions up to their limits, cleaned", async () => {
    const product = await seedProduct();
    const text = "x".repeat(2000);
    const instructions = "y".repeat(1000);

    await expect(
      updateTemplate(product, { channel: "email", text: `\u200B${text}\n`, instructions }),
    ).resolves.toMatchObject({ template: { text, instructions } });
  });

  it("sends the assistant to get_product when there is no template yet", async () => {
    const product = await seedSubscriber("acme");

    await expect(updateTemplate(product)).resolves.toEqual({
      status: "no_template",
      product_id: product.id,
      next_step: expect.stringContaining("get_product"),
    });
  });

  it("answers another organization's product like one that does not exist", async () => {
    const product = await seedProduct();
    const { organizationId } = await seedSubscriber("rival");

    await expect(updateTemplate({ ...product, organizationId })).rejects.toMatchObject(NOT_FOUND);
    await expect(
      updateTemplate({ ...product, id: "unknown", organizationId }),
    ).rejects.toMatchObject(NOT_FOUND);
    await expect(replyTemplateOf(product)).resolves.toMatchObject({ version: 1 });
  });
});

describe("the style previews of a day on D1 (integration)", () => {
  const NO_PREVIEW = {
    preview: null,
    next_step: expect.stringMatching(/template is saved and that there is no preview for now/),
  };

  const previewsKey = ({ organizationId }: Subscriber) => `engine:style-previews:${organizationId}`;

  async function usePreviews(product: Subscriber, used: number): Promise<void> {
    for (let preview = 0; preview < used; preview += 1) {
      await countHit({ count: used, key: previewsKey(product) });
    }
  }

  it("are twenty for an organization, and only those that were started count", async () => {
    const product = await seedProduct();
    const rival = await seedSubscriber("rival");
    await seedTemplates(rival);
    const calls = serveWriter(...Array.from({ length: 6 }, () => writesReply(NEW_REPLY)));
    let changes = 0;
    const change = async (owner = product) => {
      changes += 1;
      return updateTemplate(owner, { instructions: `Style ${String(changes)}` });
    };

    await usePreviews(product, 14);
    const lead = await seedReadyLead(product, 90);
    failNextSend(new Error("queue unavailable"));
    await expect(change()).rejects.toThrow("queue unavailable");

    for (let preview = 0; preview < 4; preview += 1) {
      await expect(change()).resolves.toMatchObject({ preview: { lead_id: lead.id } });
    }

    await expect(
      updateTemplate(product, { instructions: `Style ${String(changes)}` }),
    ).resolves.toMatchObject({ preview: { lead_id: lead.id } });
    await expect(change()).resolves.toMatchObject(NO_PREVIEW);

    await seedReadyLead(product, 80);
    env.OPENROUTER_API_KEY = undefined;
    await expect(change()).resolves.toMatchObject(NO_PREVIEW);
    env.OPENROUTER_API_KEY = OPENROUTER_KEY;
    await expect(change()).resolves.toMatchObject({ preview: { text: NEW_REPLY } });

    expect(calls).toHaveLength(5);
    await expect(change()).resolves.toMatchObject({
      status: "updated",
      template: { instructions: `Style ${String(changes)}` },
      ...NO_PREVIEW,
    });
    await expect(replyTemplateOf(product)).resolves.toMatchObject({ version: changes + 1 });
    expect(calls).toHaveLength(5);
    expect(sentJobs).toEqual([]);

    await seedReadyLead(rival, 90);
    await expect(change(rival)).resolves.toMatchObject({ preview: { text: NEW_REPLY } });
  });

  it("count a change made while a preview is written, which is then paid once more", async () => {
    const product = await seedProduct();
    const lead = await seedReadyLead(product, 90);
    await usePreviews(product, 18);
    const calls = serveWriter(
      async () => {
        await expect(
          updateTemplate(product, { instructions: "Changed meanwhile." }),
        ).resolves.toMatchObject({ status: "working", preview_lead_id: lead.id });
        return writesReply("The first reply")();
      },
      writesReply(NEW_REPLY),
      writesReply("One too many"),
    );

    await expect(updateTemplate(product, { instructions: "First." })).resolves.toMatchObject({
      preview: { lead_id: lead.id, text: NEW_REPLY },
    });
    expect(calls).toHaveLength(2);

    await expect(updateTemplate(product, { instructions: "Last." })).resolves.toMatchObject(
      NO_PREVIEW,
    );
    expect(calls).toHaveLength(2);
  });

  it("count a preview whose lead someone else has written at that very moment", async () => {
    const product = await seedProduct();
    const lead = await seedReadyLead(product, 90);
    await usePreviews(product, 19);
    const calls = serveWriter(writesReply(NEW_REPLY), writesReply("One too many"));
    const list = repositories.lead.list.bind(repositories.lead);
    const listing = vi.spyOn(repositories.lead, "list").mockImplementationOnce(async (options) => {
      const leads = await list(options);
      await requestDraft(await storedLead(lead.id));
      return leads;
    });

    await expect(updateTemplate(product, { instructions: "First." })).resolves.toMatchObject({
      preview: { lead_id: lead.id, text: NEW_REPLY },
    });
    listing.mockRestore();
    await expect(updateTemplate(product, { instructions: "Last." })).resolves.toMatchObject(
      NO_PREVIEW,
    );
    expect(calls).toHaveLength(1);
  });

  it("are counted by one object, which a refused preview leaves at twenty", async () => {
    const product = await seedProduct();
    await seedReadyLead(product, 90);
    await usePreviews(product, 19);
    serveWriter(writesReply(NEW_REPLY));
    await changeReplyTemplate(product, 1);
    const earlierCalls = durableObjectCalls.length;

    const answers = await Promise.all(
      Array.from({ length: 3 }, async () =>
        updateTemplate(product, { instructions: "Changed meanwhile." }),
      ),
    );

    expect(answers.filter(({ preview }) => preview !== null)).toHaveLength(1);
    const counting = durableObjectCalls
      .slice(earlierCalls)
      .filter(({ name }) => name.includes(previewsKey(product)));
    expect(new Set(counting.map(({ name }) => name)).size).toBe(1);
    expect(counting.map(({ action }) => action).sort()).toEqual([
      "window-increment",
      "window-increment",
      "window-increment",
      "window-release",
      "window-release",
    ]);
    await expect(countHit({ count: 20, key: previewsKey(product) })).resolves.toMatchObject({
      isWithin: false,
    });
  });
});
