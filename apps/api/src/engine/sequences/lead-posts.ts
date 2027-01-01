import { linkedinPostId } from "@huglead/shared/utils";
import { type LinkedinPost, listPostsOf, readPost } from "../vendors/unipile-linkedin.js";
import { isGoneAtProvider } from "../vendors/unipile.js";
import { sequenceConstants } from "./constants.js";
import type { AddressedTask } from "./step-task.js";

type MayAnswer = (post: LinkedinPost) => boolean;

/** Nobody can write about a picture or a video without having seen it. */
export function hasWords({ text }: LinkedinPost): boolean {
  return text.trim() !== "";
}

async function postBehindLead({ account, lead }: AddressedTask): Promise<LinkedinPost | null> {
  const postId = linkedinPostId(lead.topSignal?.url ?? "");

  if (postId === null) {
    return null;
  }

  try {
    return await readPost(account.unipileAccountId, postId);
  } catch (err) {
    if (isGoneAtProvider(err)) {
      return null;
    }

    throw err;
  }
}

/** The post that made somebody a lead, else their latest one that isn't old. */
export async function postOf(
  task: AddressedTask,
  personId: string,
  mayAnswer: MayAnswer,
): Promise<LinkedinPost | undefined> {
  const isTheirs = (post: LinkedinPost) =>
    post.authorId === personId && !post.isRepost && mayAnswer(post);
  const own = await postBehindLead(task);

  if (own !== null && isTheirs(own)) {
    return own;
  }

  const oldest = new Date(Date.now() - sequenceConstants.postMaxAgeMs);
  const posts = await listPostsOf(task.account.unipileAccountId, personId);
  const [newest] = posts
    .flatMap(({ createdAt, ...post }) => (createdAt === null ? [] : [{ ...post, createdAt }]))
    .filter((post) => post.createdAt >= oldest && isTheirs(post))
    .toSorted((one, other) => other.createdAt.getTime() - one.createdAt.getTime());

  return newest;
}
