import type { ContentNetwork } from "@huglead/db";
import { linkedinProblems, type Speaker } from "./linkedin-checks.js";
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

export interface StorySource extends Omit<PostSource, "instructions"> {
  speaker: Speaker;
}

interface PostGuide {
  problemsOf: (text: PostText, source: StorySource) => PostProblem[];
  prompt: string;
}

export const postGuides: Readonly<Record<ContentNetwork, PostGuide>> = {
  linkedin: {
    problemsOf: (text, { previousPosts, speaker }) =>
      linkedinProblems(text, previousPosts, speaker),
    prompt: linkedinPrompt,
  },
  x: {
    problemsOf: xProblems,
    prompt: xPrompt,
  },
};

export function postProblems(
  network: ContentNetwork,
  { facts, post }: WrittenPost,
  source: StorySource,
): PostProblem[] {
  const { problemsOf, prompt } = postGuides[network];
  const text = readPost(post, source.publisher);
  const problems = commonProblems(text, facts, { ...source, instructions: prompt });

  return post === "" ? problems : [...problems, ...problemsOf(text, source)];
}
