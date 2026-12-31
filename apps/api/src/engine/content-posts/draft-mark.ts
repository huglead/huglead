import { createHmac, randomUUID } from "node:crypto";
import { env } from "../../env.js";
import { isSameText } from "../../lib/same-text.js";
import { AdaptlyPostError } from "../vendors/adaptlypost.js";

interface MarkedDraft {
  link: string | null;
  text: string;
}

const MARK = /^Huglead is writing this post: ([\da-f-]{36}) [\da-f]{64}$/;
const PART_OF_MARK = /Huglead is writing this post: [\da-f]{8}-/i;

function markOf(id: string, link: string | null): string | null {
  const secret = env.ADAPTLYPOST_WEBHOOK_SECRET;

  if (secret === undefined) {
    return null;
  }

  const subject = `content_draft:${id}:${link ?? ""}`;
  const signature = createHmac("sha256", secret).update(subject).digest("hex");

  return `Huglead is writing this post: ${id} ${signature}`;
}

export function newDraftMark(link: string | null): string {
  const mark = markOf(randomUUID(), link);

  if (mark === null) {
    throw new AdaptlyPostError("AdaptlyPost post_create needs the webhook's secret");
  }

  return mark;
}

export function isDraftMark({ link, text }: MarkedDraft): boolean {
  const [, id] = MARK.exec(text) ?? [];
  const mark = id === undefined ? null : markOf(id, link);

  return mark !== null && isSameText(text, mark);
}

export function hasDraftMark(text: string): boolean {
  return PART_OF_MARK.test(text);
}
