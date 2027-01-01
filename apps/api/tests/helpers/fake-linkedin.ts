import { httpStatus } from "@huglead/shared/constants";
import type { Context, Hono } from "hono";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import type { FakeAccount, FakePartOptions, UnipileFailure } from "./fake-unipile-part.js";

const ProfileQuerySchema = z.strictObject({ variant: z.literal("linkedin_classic") });

const RequestBodySchema = z.strictObject({
  message: z.string().min(1).max(300).optional(),
  user_id: z.string().min(1),
});

const RequestsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  type: z.enum(["received", "sent"]),
});

const VisitQuerySchema = z.strictObject({ token: z.string().min(1) });

const NewChatBodySchema = z.strictObject({ text: z.string().min(1), users_ids: z.string().min(1) });

const MessageBodySchema = z.strictObject({ text: z.string().min(1) });

const MessagesQuerySchema = z.strictObject({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).optional(),
  offset: z.string().optional(),
});

type Distance = "FIRST_DEGREE" | "OUT_OF_NETWORK" | "SECOND_DEGREE" | "THIRD_DEGREE";

interface Relation {
  distance: Distance | null;
  request: "received" | "sent" | null;
}

export interface FakePerson extends Relation {
  id: string;
  name: string;
  slug: string;
  takesVisits: boolean;
}

interface FakeChat {
  accountId: string;
  id: string;
  personIds: string[];
  type: "1to1" | "group";
}

export interface FakeLinkedinMessage {
  accountId: string;
  attachments: object[];
  chatId: string;
  id: string;
  isEvent: boolean;
  senderId: string;
  text: string;
  timestamp: string;
}

export interface FakeAct {
  accountId: string;
  at: number;
  personId: string;
}

interface FakeRequest extends FakeAct {
  note: string | null;
}

const VISIT_TOKEN = "visit-token of ";

type LostAnswer = () => Promise<Response>;

export class FakeLinkedin {
  public hidesMessageIds = false;

  public readonly messages: FakeLinkedinMessage[] = [];

  public readonly follows: FakeAct[] = [];

  public readonly requests: FakeRequest[] = [];

  public readonly visits: FakeAct[] = [];

  public readonly withdrawals: FakeAct[] = [];

  private readonly chats: FakeChat[] = [];

  private readonly lost: LostAnswer[] = [];

  private readonly options: FakePartOptions;

  private readonly people: FakePerson[] = [];

  private readonly refusals: UnipileFailure[] = [];

  private readonly relations = new Map<string, Relation>();

  public constructor(app: Hono, options: FakePartOptions) {
    this.options = options;
    app.get("/v2/:accountId/users/me/relation-requests", (c) => this.listRequests(c));
    app.post("/v2/:accountId/users/me/relation-requests", async (c) => this.ask(c));
    app.post("/v2/:accountId/users/me/relation-requests/:requestId/cancel", async (c) =>
      this.withdraw(c),
    );
    app.post("/v2/:accountId/users/me/follow/:userId", async (c) => this.follow(c));
    app.post("/v2/:accountId/users/visit-profile", async (c) => this.visit(c));
    app.get("/v2/:accountId/users/:userId", (c) => this.readProfile(c));
    app.get("/v2/:accountId/users/:userId/chat", (c) => this.findChat(c));
    app.post("/v2/:accountId/inboxes/CLASSIC_PRIMARY/chats/send", async (c) => this.startChat(c));
    app.get("/v2/:accountId/chats/:chatId", (c) => this.readChat(c));
    app.get("/v2/:accountId/chats/:chatId/messages", (c) => this.listMessages(c));
    app.post("/v2/:accountId/chats/:chatId/messages/send", async (c) => this.sendInChat(c));
  }

  public join(slug: string, change: Partial<FakePerson> = {}): FakePerson {
    const person: FakePerson = {
      distance: "SECOND_DEGREE",
      id: `ACoAA${randomUUID()}`,
      name: slug,
      request: null,
      slug,
      takesVisits: true,
      ...change,
    };
    this.people.push(person);

    return person;
  }

  public moveTo(accountId: string, before: string): void {
    [...this.chats, ...this.messages, ...this.requests]
      .filter((item) => item.accountId === before)
      .forEach((item) => Object.assign(item, { accountId }));
    this.people.forEach(({ id }) => {
      this.relations.set(`${accountId} ${id}`, this.relationOf(before, id));
    });
  }

  public leave({ id }: FakePerson): void {
    this.people.splice(0, this.people.length, ...this.people.filter((one) => one.id !== id));
  }

  public relate(accountId: string, { id }: FakePerson, relation: Partial<Relation>): void {
    Object.assign(this.relationOf(accountId, id), relation);
  }

  public chatWith(
    accountId: string,
    people: readonly FakePerson[],
    type: FakeChat["type"] = "1to1",
  ): FakeChat {
    const chat = {
      accountId,
      id: `chat_${randomUUID()}`,
      personIds: people.map(({ id }) => id),
      type,
    };
    this.chats.push(chat);

    return chat;
  }

  public openChat(accountId: string, person: FakePerson): FakeChat {
    return this.chatOf(accountId, person.id) ?? this.chatWith(accountId, [person]);
  }

  public addMessage(
    { accountId, id: chatId }: Pick<FakeChat, "accountId" | "id">,
    senderId: string,
    change: Partial<FakeLinkedinMessage> = {},
  ): FakeLinkedinMessage {
    const message = {
      accountId,
      attachments: [],
      chatId,
      id: `message_${randomUUID()}`,
      isEvent: false,
      senderId,
      text: "",
      timestamp: new Date().toISOString(),
      ...change,
    };
    this.messages.push(message);

    return message;
  }

  public sentBy(accountId: string): FakeLinkedinMessage[] {
    const own = this.people.map(({ id }) => id);
    return this.messages.filter(
      (message) => message.accountId === accountId && !own.includes(message.senderId),
    );
  }

  public personAt(slug: string): FakePerson {
    const person = this.people.find((one) => one.slug === slug);

    if (person === undefined) {
      throw new Error(`Nobody is at ${slug} on the fake LinkedIn`);
    }

    return person;
  }

  public accountsThatKnow(person: FakePerson): string[] {
    const asking = this.requests.filter(({ personId }) => personId === person.id);
    const writing = this.chatsWith(person);

    return [...new Set([...asking, ...writing].map(({ accountId }) => accountId))];
  }

  public chatsWith(person: FakePerson): FakeChat[] {
    return this.chats.filter(({ personIds }) => personIds.includes(person.id));
  }

  public messagesTo(person: FakePerson): FakeLinkedinMessage[] {
    const chatIds = this.chatsWith(person).map(({ id }) => id);

    return this.messages.filter(
      ({ chatId, senderId }) => chatIds.includes(chatId) && senderId !== person.id,
    );
  }

  public textsTo(person: FakePerson): string[] {
    return this.messagesTo(person).map(({ text }) => text);
  }

  public loseNextAnswer(answer: LostAnswer): void {
    this.lost.push(answer);
  }

  public refuseNext(failure: UnipileFailure): void {
    this.refusals.push(failure);
  }

  public toMessage(
    { attachments, chatId, id, isEvent, senderId, text, timestamp }: FakeLinkedinMessage,
    { user_id: ownId }: Pick<FakeAccount, "user_id">,
  ) {
    return {
      object: "Message",
      id,
      attachments,
      chat_id: chatId,
      is_delivered: true,
      is_deleted: false,
      is_edited: false,
      is_event: isEvent,
      is_hidden: false,
      is_seen: false,
      is_sender: senderId === ownId,
      provider: "linkedin",
      sender_id: senderId,
      ...(text !== "" && { text }),
      timestamp,
    };
  }

  private relationOf(accountId: string, personId: string): Relation {
    const key = `${accountId} ${personId}`;
    const person = this.people.find(({ id }) => id === personId);
    const { distance = null, request = null } = person ?? {};
    const relation = this.relations.get(key) ?? { distance, request };
    this.relations.set(key, relation);

    return relation;
  }

  private chatOf(accountId: string, personId: string): FakeChat | undefined {
    return this.chats.find(
      (chat) =>
        chat.accountId === accountId && chat.type === "1to1" && chat.personIds.includes(personId),
    );
  }

  private refuseUnknown(c: Context): Response {
    return this.options.refuse(c, {
      status: httpStatus.NOT_FOUND,
      type: "provider/resource_not_found",
    });
  }

  private refuseInvalid(c: Context): Response {
    return this.options.refuse(c, {
      status: httpStatus.BAD_REQUEST,
      type: "api/invalid_parameters",
    });
  }

  private personIn(c: Context): FakePerson | undefined {
    const wanted = c.req.param("userId");
    return this.people.find(({ id, slug }) => id === wanted || slug === wanted);
  }

  private readProfile(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    if (!ProfileQuerySchema.safeParse(c.req.query()).success) {
      return this.refuseInvalid(c);
    }

    const person = this.personIn(c);

    if (person === undefined) {
      return this.refuseUnknown(c);
    }

    const { distance, request } = this.relationOf(account.id, person.id);

    return c.json({
      object: "UserProfile",
      id: person.id,
      type: "individual",
      display_name: person.name,
      is_blocked: false,
      provider: "linkedin",
      public_identifier: person.slug,
      specifics: {
        ...(distance !== null && { network_distance: distance }),
        notify_visit_token: person.takesVisits ? `${VISIT_TOKEN}${person.id}` : null,
        ...(request !== null && {
          relation_request: { object: "RelationRequest", type: request, id: `rr_${person.id}` },
          relation_request_status: "PENDING",
        }),
      },
    });
  }

  private async act(
    c: Context,
    find: () => FakePerson | undefined,
    run: (account: FakeAccount, person: FakePerson) => UnipileFailure | null,
  ): Promise<Response> {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const person = find();
    const failure = this.refusals.shift() ?? null;

    if (failure !== null || person === undefined) {
      return failure === null ? this.refuseUnknown(c) : this.options.refuse(c, failure);
    }

    const refusal = run(account, person);

    if (refusal !== null) {
      return this.options.refuse(c, refusal);
    }

    return this.lost.shift()?.() ?? c.json({ object: "Done" });
  }

  private async visit(c: Context): Promise<Response> {
    const token = VisitQuerySchema.safeParse(c.req.query()).data?.token;

    return this.act(
      c,
      () => this.people.find(({ id }) => token === `${VISIT_TOKEN}${id}`),
      ({ id: accountId }, { id: personId }) => {
        this.visits.push({ accountId, at: Date.now(), personId });
        return null;
      },
    );
  }

  private async follow(c: Context): Promise<Response> {
    return this.act(
      c,
      () => this.personIn(c),
      ({ id: accountId }, { id: personId }) => {
        const isFollowed = this.follows.some(
          (one) => one.accountId === accountId && one.personId === personId,
        );

        if (isFollowed) {
          return { status: httpStatus.CONFLICT, type: "provider/conflict" };
        }

        this.follows.push({ accountId, at: Date.now(), personId });
        return null;
      },
    );
  }

  private async withdraw(c: Context): Promise<Response> {
    return this.act(
      c,
      () => this.people.find(({ id }) => c.req.param("requestId") === `rr_${id}`),
      ({ id: accountId }, { id: personId }) => {
        const relation = this.relationOf(accountId, personId);

        if (relation.request !== "sent") {
          return { status: httpStatus.NOT_FOUND, type: "provider/resource_not_found" };
        }

        relation.request = null;
        this.withdrawals.push({ accountId, at: Date.now(), personId });
        return null;
      },
    );
  }

  private async ask(c: Context): Promise<Response> {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const refusal = this.refusals.shift();

    if (refusal !== undefined) {
      return this.options.refuse(c, refusal);
    }

    const body = RequestBodySchema.safeParse(await c.req.json());
    const person = this.people.find(({ id }) => id === body.data?.user_id);

    if (person === undefined) {
      return this.refuseInvalid(c);
    }

    const relation = this.relationOf(account.id, person.id);

    if (relation.request === "sent") {
      return this.options.refuse(c, {
        detail: "A relation request has already been sent to this user.",
        status: httpStatus.CONFLICT,
        type: "provider/conflict",
      });
    }

    this.requests.push({
      accountId: account.id,
      at: Date.now(),
      note: body.data?.message ?? null,
      personId: person.id,
    });
    relation.request = relation.distance === "FIRST_DEGREE" ? null : "sent";

    return (
      this.lost.shift()?.() ??
      c.json(
        {
          object: "RelationRequest",
          type: "sent",
          id: `rr_${person.id}`,
          created_at: new Date().toISOString(),
          user: { id: person.id, object: "User", type: "individual", display_name: person.name },
        },
        httpStatus.CREATED,
      )
    );
  }

  private listRequests(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const query = RequestsQuerySchema.safeParse(c.req.query());

    if (!query.success) {
      return this.refuseInvalid(c);
    }

    const { limit, offset, type } = query.data;
    const waiting = this.people.filter(
      ({ id }) => this.relationOf(account.id, id).request === type,
    );

    return c.json({
      object: "RelationRequests",
      data: waiting.slice(offset, offset + limit).map(({ id, name }) => ({
        object: "RelationRequest",
        type,
        id: `rr_${id}`,
        user: { id, object: "User", type: "individual", display_name: name },
      })),
      total_count: waiting.length,
    });
  }

  private findChat(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const chat = this.chatOf(account.id, c.req.param("userId") ?? "");
    return c.json({ object: "ChatLookup", data: chat === undefined ? [] : [{ chat_id: chat.id }] });
  }

  private async startChat(c: Context): Promise<Response> {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const refusal = this.refusals.shift();

    if (refusal !== undefined) {
      return this.options.refuse(c, refusal);
    }

    const body = NewChatBodySchema.safeParse(await c.req.json());
    const person = this.people.find(({ id }) => id === body.data?.users_ids);

    if (!body.success || person === undefined) {
      return this.refuseInvalid(c);
    }

    if (this.relationOf(account.id, person.id).distance !== "FIRST_DEGREE") {
      return this.options.refuse(c, {
        status: httpStatus.UNPROCESSABLE_CONTENT,
        type: "provider/unprocessable_entity",
      });
    }

    const chat = this.openChat(account.id, person);
    const { id } = this.addMessage(chat, account.user_id, { text: body.data.text });

    return (
      this.lost.shift()?.() ??
      c.json({
        object: "ChatStarted",
        chat_id: chat.id,
        message_id: this.hidesMessageIds ? null : id,
      })
    );
  }

  private readChat(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const chat = this.chatIn(c, account);

    return chat === undefined
      ? this.refuseUnknown(c)
      : c.json({
          object: "Chat",
          id: chat.id,
          is_1to1: chat.type === "1to1",
          is_group: chat.type === "group",
          type: chat.type,
        });
  }

  private chatIn(c: Context, account: FakeAccount): FakeChat | undefined {
    return this.chats.find(
      ({ accountId, id }) => accountId === account.id && id === c.req.param("chatId"),
    );
  }

  private listMessages(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const chat = this.chatIn(c, account);

    if (chat === undefined) {
      return this.refuseUnknown(c);
    }

    if (!MessagesQuerySchema.safeParse(c.req.query()).success) {
      return this.refuseInvalid(c);
    }

    const newestFirst = this.messages.filter(({ chatId }) => chatId === chat.id).toReversed();

    return this.options.page(
      c,
      newestFirst.map((message) => this.toMessage(message, account)),
      "Messages",
    );
  }

  private async sendInChat(c: Context): Promise<Response> {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const refusal = this.refusals.shift();

    if (refusal !== undefined) {
      return this.options.refuse(c, refusal);
    }

    const chat = this.chatIn(c, account);
    const body = MessageBodySchema.safeParse(await c.req.json());

    if (chat === undefined || !body.success) {
      return chat === undefined ? this.refuseUnknown(c) : this.refuseInvalid(c);
    }

    const { id } = this.addMessage(chat, account.user_id, { text: body.data.text });

    return (
      this.lost.shift()?.() ??
      c.json({ object: "MessageSent", message_id: this.hidesMessageIds ? null : id })
    );
  }
}
