import { time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import type { EngineMessage } from "../../src/engine/messages.js";
import { runSequences } from "../../src/engine/sequences/run-sequences.js";
import { jobDelays, sentJobs, settleBackgroundWork } from "./cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "./engine-batch.js";

interface WaitingJob {
  dueAt: number;
  job: EngineMessage;
}

export interface EngineClockOptions {
  /** How often the queue brings every job, all at the same moment. */
  copies?: number;
  /** How many runs of the cron overlap. */
  crons?: number;
}

/** The queue and the cron of the engine, at the time the test says it is. */
export class EngineClock {
  private readonly copies: number;

  private readonly crons: number;

  private readonly running: Array<() => void> = [];

  private readonly waiting: WaitingJob[] = [];

  public constructor({ copies = 1, crons = 1 }: EngineClockOptions = {}) {
    this.copies = copies;
    this.crons = crons;
  }

  public get jobs(): readonly EngineMessage[] {
    this.collect();
    return this.waiting.map(({ job }) => job);
  }

  /** Ends everything that runs, wherever it is, as when its isolate dies. */
  public kill(): void {
    this.running.splice(0).forEach((end) => end());
  }

  /** Waits for a job or a request, which `kill` may end before it is through. */
  public async run(work: Promise<unknown>): Promise<void> {
    const { promise: end, resolve } = Promise.withResolvers<void>();
    this.running.push(resolve);
    await Promise.race([work, end]);
    await settleBackgroundWork();
  }

  public async deliver(job: EngineMessage): Promise<boolean> {
    const id = randomUUID();
    await this.run(consumeEngineBatch(batchOf(delivery(id, job))));

    return outcomes.get(id) === "acknowledged";
  }

  public async runCron(): Promise<void> {
    await Promise.all(Array.from({ length: this.crons }, runSequences));
    await this.deliverDue();
  }

  public async deliverDue(): Promise<void> {
    this.collect();
    const due = this.waiting.filter(({ dueAt }) => dueAt <= Date.now());

    if (due.length === 0) {
      return;
    }

    for (const waiting of due) {
      this.waiting.splice(this.waiting.indexOf(waiting), 1);
    }

    for (const { job } of due) {
      const isDone = await Promise.all(
        Array.from({ length: this.copies }, async () => this.deliver(job)),
      );

      if (isDone.includes(false)) {
        await this.deliver(job);
      }
    }

    await this.deliverDue();
  }

  public async pass(ms: number, every: number = time.FIVE_MINUTES): Promise<void> {
    const until = Date.now() + ms;
    let cronAt = Date.now() + every;

    while (Date.now() < until) {
      this.collect();
      const next = Math.min(until, cronAt, ...this.waiting.map(({ dueAt }) => dueAt));
      vi.setSystemTime(Math.max(next, Date.now()));

      if (Date.now() >= cronAt) {
        cronAt += every;
        await this.runCron();
      } else {
        await this.deliverDue();
      }
    }
  }

  private collect(): void {
    for (const job of sentJobs.splice(0)) {
      const delay = (jobDelays.get(job) ?? 0) * time.ONE_SECOND;
      this.waiting.push({ dueAt: Date.now() + delay, job });
    }
  }
}
