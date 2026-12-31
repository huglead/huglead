import { httpStatus, time } from "@huglead/shared/constants";

const COST_HEADER = "X-Treg-Cost-Micro";

interface StoredAnswer {
  answer: Response;
  at: number;
}

export function replayOf(answer: Response): Response {
  const replay = answer.clone();
  replay.headers.set("X-Treg-Original-Cost-Micro", replay.headers.get(COST_HEADER) ?? "0");
  replay.headers.set(COST_HEADER, "0");
  replay.headers.set("X-Treg-Idempotent-Replay", "true");
  replay.headers.delete("X-Treg-Result-State");

  return replay;
}

export function stillRunning(): Response {
  return Response.json(
    { detail: { error: "idempotency_in_progress" } },
    {
      status: httpStatus.CONFLICT,
      headers: { [COST_HEADER]: "0", "Retry-After": "2", "X-Treg-Error": "1" },
    },
  );
}

export class TregMemory {
  private readonly running = new Set<string>();

  private readonly stored = new Map<string, StoredAnswer>();

  public async answerOnce(
    { headers }: Request,
    answer: () => Promise<Response> | Response,
  ): Promise<Response> {
    const key = headers.get("idempotency-key") ?? "";
    const stored = this.stored.get(key);

    if (stored !== undefined && Date.now() - stored.at < time.ONE_DAY) {
      return replayOf(stored.answer);
    }

    if (this.running.has(key)) {
      return stillRunning();
    }

    this.running.add(key);
    const first = await answer();
    this.running.delete(key);

    if (first.ok) {
      this.stored.set(key, { answer: first.clone(), at: Date.now() });
    }

    return first;
  }
}
