import { time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { engineConstants } from "../../src/engine/constants.js";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import type { EngineMessage, EngineMessageType } from "../../src/engine/messages.js";
import { jobDelays, sentJobs } from "./cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "./engine-batch.js";

interface WaitingJob {
  attempts: number;
  dueAt: number;
  job: EngineMessage;
}

interface QueueRun {
  ranAt: number;
  type: EngineMessageType;
}

export class EngineQueue {
  public readonly ran: QueueRun[] = [];

  private waiting: WaitingJob[] = [];

  public jobs(): EngineMessage[] {
    this.receive();
    return this.waiting.map(({ job }) => job);
  }

  public count(type: EngineMessageType): number {
    return this.ran.filter((run) => run.type === type).length;
  }

  public lose(type: EngineMessageType): void {
    this.receive();
    this.waiting = this.waiting.filter(({ job }) => job.type !== type);
  }

  public repeat(type: EngineMessageType): void {
    this.receive();
    this.waiting.push(...this.waiting.filter(({ job }) => job.type === type));
  }

  public async deliverNext(until = Infinity): Promise<boolean> {
    this.receive();
    const [next] = this.waiting.toSorted((left, right) => left.dueAt - right.dueAt);

    if (next === undefined || next.dueAt > until) {
      return false;
    }

    this.waiting.splice(this.waiting.indexOf(next), 1);
    vi.setSystemTime(Math.max(next.dueAt, Date.now() + 1));
    await this.deliver([next]);
    return true;
  }

  public async deliverTogether(): Promise<void> {
    this.receive();
    const due = this.waiting.filter(({ dueAt }) => dueAt <= Date.now());
    this.waiting = this.waiting.filter((job) => !due.includes(job));
    vi.setSystemTime(Date.now() + 1);
    await this.deliver(due);
  }

  public async runFor(ms: number): Promise<void> {
    const until = Date.now() + ms;

    while (await this.deliverNext(until)) {
      this.receive();
    }

    vi.setSystemTime(Math.max(until, Date.now()));
  }

  private receive(): void {
    for (const job of sentJobs.splice(0)) {
      const delayMs = (jobDelays.get(job) ?? 0) * time.ONE_SECOND;
      this.waiting.push({ attempts: 1, dueAt: Date.now() + delayMs, job });
    }
  }

  private async deliver(jobs: readonly WaitingJob[]): Promise<void> {
    const batch = jobs.map((waiting) => ({ ...waiting, id: randomUUID() }));
    this.ran.push(...batch.map(({ job }) => ({ ranAt: Date.now(), type: job.type })));
    await consumeEngineBatch(
      batchOf(...batch.map(({ attempts, id, job }) => delivery(id, job, attempts))),
    );

    for (const { attempts, id, job } of batch) {
      const outcome = outcomes.get(id);

      if (typeof outcome === "object" && attempts < engineConstants.triesPerJob) {
        const delayMs = (outcome.retryAfterSeconds ?? 0) * time.ONE_SECOND;
        this.waiting.push({ attempts: attempts + 1, dueAt: Date.now() + delayMs, job });
      }
    }
  }
}
