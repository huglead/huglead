import { leads } from "../../fixtures";
import { PHRASE } from "./stage";

const { details, post: rachelPost } = leads.rachel;
const [message] = details.messages;

if (rachelPost?.question === undefined || message === undefined) {
  throw new Error("Rachel needs a post with a short question and a message.");
}

export const POST = rachelPost;
export const [FIRST_NAME = ""] = details.name.split(" ");

/** The film shows the opening of the draft: a greeting and the line that reuses her words. */
export const MESSAGE = { ...message, text: message.text.split("\n").slice(0, 2).join("\n") };

export const [ASK_BEFORE = ""] = rachelPost.question.split(PHRASE);
export const [GREETING = "", REPLY_LINE = ""] = MESSAGE.text.split("\n");
export const [REPLY_BEFORE = ""] = REPLY_LINE.split(PHRASE);
