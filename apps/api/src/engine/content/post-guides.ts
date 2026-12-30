import type { WrittenNetwork } from "@huglead/shared/constants";
import { linkedinProblems } from "./linkedin-checks.js";
import { linkedinPrompt } from "./linkedin-prompt.js";
import {
  commonProblems,
  type PostProblem,
  type PostSource,
  type WrittenPost,
} from "./post-checks.js";
import { type PostText, readPost } from "./post-text.js";
import { xProblems } from "./x-checks.js";
import { xPrompt } from "./x-prompt.js";

export type StorySource = Omit<PostSource, "instructions">;

interface PostGuide {
  problemsOf: (text: PostText, source: StorySource) => PostProblem[];
  prompt: string;
}

export const postGuides: Readonly<Record<WrittenNetwork, PostGuide>> = {
  linkedin: {
    problemsOf: (text, { previousPosts }) => linkedinProblems(text, previousPosts),
    prompt: linkedinPrompt,
  },
  x: {
    problemsOf: xProblems,
    prompt: xPrompt,
  },
};

export function postProblems(
  network: WrittenNetwork,
  { facts, post }: WrittenPost,
  source: StorySource,
): PostProblem[] {
  const { problemsOf, prompt } = postGuides[network];
  const text = readPost(post, source.publisher);
  const problems = commonProblems(text, facts, { ...source, instructions: prompt });

  return post === "" ? problems : [...problems, ...problemsOf(text, source)];
}
