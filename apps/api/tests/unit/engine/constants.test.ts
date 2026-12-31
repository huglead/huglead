import { SignalSource } from "@huglead/db";
import { contentLimits, time } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import { engineConstants } from "../../../src/engine/constants.js";
import { linkedinPrompt } from "../../../src/engine/content/linkedin-prompt.js";

describe("engineConstants", () => {
  it.each(Object.values(SignalSource))(
    "polls %s on a cadence step by default and at its fastest, so it can move one step at a time",
    (source) => {
      const steps: readonly number[] = engineConstants.intervalStepsMinutes;
      const defaultStep = steps.indexOf(engineConstants.defaultIntervalMinutes[source]);
      const fastestStep = steps.indexOf(engineConstants.fastestIntervalMinutes[source]);

      expect(defaultStep).toBeGreaterThanOrEqual(0);
      expect(fastestStep).toBeGreaterThanOrEqual(defaultStep);
    },
  );

  it("pays at most $0.013 for a click on a contact and $3 for all of an organization in 30 days", () => {
    const { contact, steps } = engineConstants.contactSearch;
    const { account, email, people, web } = steps;

    expect(contact).toEqual({
      maxCostMicros: 13_000,
      monthlyMaxMicros: 3_000_000,
      operation: "lead.contact",
    });

    for (const click of [
      [account, web, email],
      [people, email],
    ]) {
      const micros = click.reduce((sum, { maxCostMicros }) => sum + maxCostMicros, 0);
      expect(micros).toBeLessThanOrEqual(contact.maxCostMicros);
    }
  });

  it("pays at most $0.002 for the check of a Reddit lead and $0.50 for all of an organization in 30 days", () => {
    const { check, steps } = engineConstants.redditLinks;

    expect(check).toEqual({ monthlyMaxMicros: 500_000, operation: "lead.reddit_links" });
    expect(
      steps.question.maxCostMicros +
        steps.account.maxCostMicros +
        steps.accountQuestion.maxCostMicros,
    ).toBe(2_000);
  });

  it("has time for the article and every try at a post before the post counts as failed", () => {
    const { article, savingMs, stalledAfterMs, tries, tryTimeoutMs } =
      engineConstants.contentWriting;

    expect(article.timeoutMs + tries * tryTimeoutMs + savingMs).toBeLessThan(stalledAfterMs);
  });

  it("sets aside enough for every try at a post to have the longest input and answer", () => {
    const { article, maxPostsShown, maxPrice, maxTokens, tries, versionMaxCostMicros } =
      engineConstants.contentWriting;
    const charactersPerToken = 3;
    const postsShown = maxPostsShown.fromSameStory + maxPostsShown.recent + 1;
    const characters =
      linkedinPrompt.length +
      article.maxLength +
      postsShown * contentLimits.MAX_SAVED_TEXT_LENGTH.linkedin;
    const tryMicros =
      (characters / charactersPerToken) * maxPrice.prompt + maxTokens * maxPrice.completion;

    expect(tries * tryMicros).toBeLessThanOrEqual(versionMaxCostMicros);
  });

  it("gives up on every step before the search counts as lost", () => {
    const { photoTimeoutMs, requestLifetimeMs, steps } = engineConstants.contactSearch;
    const { account, email, web } = steps;
    const ownSiteMs = 25 * time.ONE_SECOND;
    const photoTriesMs = 2 * photoTimeoutMs;

    expect(email.timeoutMs).toBeGreaterThan(55 * time.ONE_SECOND);
    expect(
      account.timeoutMs + ownSiteMs + photoTriesMs + web.timeoutMs + email.timeoutMs,
    ).toBeLessThan(requestLifetimeMs);
  });
});
