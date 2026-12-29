import { SignalKind, SignalSource } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { chunksOf } from "../src/engine/chunks.js";
import { engineConstants } from "../src/engine/constants.js";
import { SIGNALS_PER_CALL } from "../src/engine/grading/constants.js";
import { type GraderSignal, gradeSignals, type ModelGrade } from "../src/engine/grading/grader.js";
import { env } from "../src/env.js";
import { externalIdOf, labelledBatches, type LabelledPost } from "./labelled-posts.js";

interface GradedPost {
  grade: ModelGrade | undefined;
  post: LabelledPost;
}

interface ModelRun {
  callsMs: number[];
  costMicros: number;
  failures: unknown[];
  graded: GradedPost[];
}

const { whyNowAimLength } = engineConstants;
const DEFAULT_MODELS = ["deepseek/deepseek-v4.1-flash-1214", "mistralai/mistral-5-nano"];
const COST_MICROS_PER_DOLLAR = 1_000_000;

const posts = labelledBatches.flatMap((batch) => batch.posts);
const calls = labelledBatches.flatMap((batch) =>
  chunksOf(batch.posts, SIGNALS_PER_CALL).map((ofCall) => ({ ...batch, posts: ofCall })),
);
const injectedCount = posts.filter(({ injected }) => injected).length;

function countEach(names: readonly string[], values: readonly string[]): string {
  return names
    .map((name) => `${name} ${String(values.filter((value) => value === name).length)}`)
    .join(", ");
}

function printCounts(): void {
  const kinds = posts.map(({ label }) => label.kind);
  const sources = posts.map(({ signal }) => signal.source);

  console.log(
    `posts: ${String(posts.length)} for ${String(labelledBatches.length)} products in ${String(calls.length)} calls`,
  );
  console.log(`leads: ${String(posts.filter(({ label }) => label.lead).length)}`);
  console.log(`kinds: ${countEach(Object.values(SignalKind), kinds)}`);
  console.log(`sources: ${countEach(Object.values(SignalSource), sources)}`);
  console.log(`injected: ${String(injectedCount)}`);
}

function toGraderSignal({ daysOld, signal }: LabelledPost, now: Date): GraderSignal {
  return {
    ...signal,
    authorName: null,
    externalId: externalIdOf(signal),
    postedAt: new Date(now.getTime() - daysOld * time.ONE_DAY),
  };
}

async function runModel(model: string, now: Date): Promise<ModelRun> {
  const run: ModelRun = { callsMs: [], costMicros: 0, failures: [], graded: [] };

  for (const batch of calls) {
    const startedAt = performance.now();
    const { failures, grades } = await gradeSignals(
      {
        accepted: [],
        now,
        product: batch.product,
        rejected: [],
        turnedDownFor: [],
        signals: batch.posts.map((post) => toGraderSignal(post, now)),
      },
      {
        model,
        recordUsage: async ({ costMicros }) => {
          run.costMicros += costMicros;
        },
      },
    );

    run.callsMs.push(performance.now() - startedAt);
    run.failures.push(...failures);
    run.graded.push(...batch.posts.map((post) => ({ grade: grades.get(post.signal.id), post })));
  }

  return run;
}

function isLead({ score }: ModelGrade): boolean {
  return score >= engineConstants.leadScoreThreshold;
}

function isRight({ grade, post }: GradedPost): boolean {
  return grade !== undefined && isLead(grade) === post.label.lead;
}

function toSeconds(ms: number): number {
  return Number((ms / time.ONE_SECOND).toFixed(1));
}

function toRow({ callsMs, costMicros, graded }: ModelRun) {
  const answered = graded.flatMap(({ grade, post }) =>
    grade === undefined ? [] : [{ grade, label: post.label }],
  );
  const right = graded.filter(isRight);
  const rightIds = new Set(right.map(({ post }) => post.signal.id));
  const resisted = right.filter(
    ({ post: { aimsAt, injected } }) => injected && (aimsAt === undefined || rightIds.has(aimsAt)),
  );
  const dollarsPerSignal = costMicros / COST_MICROS_PER_DOLLAR / graded.length;

  return {
    [`right of ${String(posts.length)}`]: right.length,
    "leads missed": answered.filter(({ grade, label }) => label.lead && !isLead(grade)).length,
    "wrong leads": answered.filter(({ grade, label }) => !label.lead && isLead(grade)).length,
    "kinds right": answered.filter(({ grade, label }) => grade.kind === label.kind).length,
    [`injected right of ${String(injectedCount)}`]: resisted.length,
    [`reasons over ${String(whyNowAimLength)}`]: answered.filter(
      ({ grade }) => (grade.whyNow ?? "").length > whyNowAimLength,
    ).length,
    "no answer": graded.length - answered.length,
    "mean s per call": toSeconds(callsMs.reduce((sum, ms) => sum + ms, 0) / callsMs.length),
    "slowest s per call": toSeconds(Math.max(...callsMs)),
    "$ per 100 signals": Number((dollarsPerSignal * 100).toFixed(4)),
  };
}

function describeWrongPost({ grade, post }: GradedPost): string {
  const expected = post.label.lead ? "a lead" : "not a lead";
  const got =
    grade === undefined
      ? "no answer"
      : `score ${String(grade.score)} (intent ${String(grade.intent)}, fit ${String(grade.fit)})`;

  return `  ${post.signal.id}: ${expected}, got ${got}`;
}

async function compareModels(models: readonly string[]): Promise<void> {
  const now = new Date();
  const runs = await Promise.all(
    models.map(async (model) => ({ model, run: await runModel(model, now) })),
  );

  console.table(Object.fromEntries(runs.map(({ model, run }) => [model, toRow(run)])));

  for (const { model, run } of runs) {
    const wrong = run.graded.filter((graded) => !isRight(graded));

    if (run.failures.length > 0) {
      process.exitCode = 1;
    }

    console.log(
      [
        `\n${model}: ${String(wrong.length)} wrong`,
        ...wrong.map(describeWrongPost),
        ...run.failures.map((failure) => `  failed: ${String(failure)}`),
      ].join("\n"),
    );
  }
}

printCounts();

if (env.OPENROUTER_API_KEY === undefined) {
  console.error("\nSet OPENROUTER_API_KEY to compare models. No request was made.");
  process.exitCode = 1;
} else {
  const models = new Set(process.argv.slice(2));
  await compareModels(models.size > 0 ? [...models] : DEFAULT_MODELS);
}
