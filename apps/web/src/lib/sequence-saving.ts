import type { SequenceDto, SequenceStep } from "@huglead/shared/dtos";
import type { LockedSteps } from "@huglead/shared/sequence";
import { createStore, type StoreApi } from "zustand/vanilla";
import { isSame } from "./autosave";
import { outdatedText } from "./sequences";
import { trackSave } from "./unsaved-changes";

type Steps = readonly SequenceStep[];

type Travel = "redo" | "undo";

type SequenceAction = { kind: "change"; steps: Steps } | { kind: Travel };

export type SequenceSave = SequenceAction & { version: number };

export interface SequenceDraft extends Pick<SequenceDto, "canRedo" | "canUndo" | "leads"> {
  isCatchingUp: boolean;
  locked: LockedSteps;
  steps: Steps;
}

interface SequenceSaverInput {
  loadNewest: () => Promise<SequenceDto | null>;
  onFailed: (retry: () => void) => void;
  onNewer: () => void;
  onOutdated: (text: string) => void;
  save: (save: SequenceSave) => Promise<SequenceDto>;
}

interface Typing {
  before: Steps;
  field: string;
}

const TYPING_WAIT_MS = 1500;

function lockedOf({ passed }: SequenceDto): LockedSteps {
  return new Set(passed);
}

function draftOf(sequence: SequenceDto): SequenceDraft {
  const { canRedo, canUndo, leads, steps } = sequence;
  return { canRedo, canUndo, isCatchingUp: false, leads, locked: lockedOf(sequence), steps };
}

export class SequenceSaver {
  public readonly store: StoreApi<SequenceDraft>;
  private readonly future: Steps[] = [];
  private hasNewer: boolean;
  private hasOlder: boolean;
  private readonly input: SequenceSaverInput;
  private isLost = false;
  private readonly past: Steps[] = [];
  private queue: SequenceAction[] = [];
  /** Brings back what a failed save took away, until something newer is there. */
  private retry: (() => void) | null = null;
  private saved: SequenceDto;
  private stopTracking: (() => void) | null = null;
  private turn = Promise.resolve();
  private typing: Typing | null = null;
  private typingTimer: ReturnType<typeof setTimeout> | undefined;

  public constructor(sequence: SequenceDto, input: SequenceSaverInput) {
    this.hasNewer = sequence.canRedo;
    this.hasOlder = sequence.canUndo;
    this.input = input;
    this.saved = sequence;
    this.store = createStore<SequenceDraft>()(() => draftOf(sequence));
  }

  public open(): () => void {
    const listeners = new AbortController();

    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          this.flush();
        }
      },
      { signal: listeners.signal },
    );

    return () => {
      listeners.abort();
      this.flush();
    };
  }

  public receive(sequence: SequenceDto): void {
    if (!this.isIdle || sequence.version < this.saved.version) {
      return;
    }

    if (sequence.version > this.saved.version) {
      this.show(sequence);
      this.input.onNewer();
    } else {
      this.saved = sequence;
      this.store.setState({ leads: sequence.leads, locked: lockedOf(sequence) });
    }
  }

  public change(steps: Steps, field: string | null = null): void {
    if (this.state.isCatchingUp) {
      return;
    }

    if (this.typing?.field !== field) {
      this.flush();
    }

    this.retry = null;
    const before = this.typing?.before ?? this.state.steps;
    this.store.setState({ canRedo: false, canUndo: true, steps });

    if (field === null) {
      this.keep(before);
      return;
    }

    this.typing = { before, field };
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => this.flush(), TYPING_WAIT_MS);
    this.track();
  }

  public flush(): void {
    clearTimeout(this.typingTimer);

    if (this.typing !== null) {
      const { before } = this.typing;
      this.typing = null;
      this.keep(before);
    }
  }

  /** The version with every change in it, those of a failed save too, or `null` when one is lost. */
  public async savedVersion(): Promise<number | null> {
    this.flush();
    this.retry?.();
    return this.isIdle || (await this.finish()) ? this.saved.version : null;
  }

  public redo(): void {
    this.travel("redo", this.future, this.past);
  }

  public undo(): void {
    this.travel("undo", this.past, this.future);
  }

  private get isIdle(): boolean {
    return this.typing === null && this.queue.length === 0 && !this.state.isCatchingUp;
  }

  private get state(): SequenceDraft {
    return this.store.getState();
  }

  private travel(kind: Travel, from: Steps[], to: Steps[]): void {
    this.flush();
    const { canRedo, canUndo, isCatchingUp, steps } = this.state;

    if (isCatchingUp || !(kind === "undo" ? canUndo : canRedo)) {
      return;
    }

    const known = from.pop();
    to.push(steps);
    this.store.setState({ isCatchingUp: known === undefined, steps: known ?? steps });
    this.showHistory();
    this.enqueue({ kind });
  }

  private keep(before: Steps): void {
    const { steps } = this.state;

    if (!isSame(before, steps)) {
      this.hasNewer = false;
      this.future.splice(0);
      this.past.push(before);
      this.enqueue({ kind: "change", steps });
    }

    this.showHistory();
    this.track();
  }

  private showHistory(): void {
    this.store.setState({
      canRedo: this.future.length > 0 || this.hasNewer,
      canUndo: this.past.length > 0 || this.hasOlder,
    });
  }

  private enqueue(action: SequenceAction): void {
    this.isLost = false;
    this.retry = null;
    this.queue.push(action);
    this.track();
    this.turn = this.turn.then(() => this.sendFirst());
  }

  private async sendFirst(): Promise<void> {
    const [action] = this.queue;

    if (action === undefined) {
      return;
    }

    try {
      this.saved = await this.input.save({ ...action, version: this.saved.version });
      this.queue.shift();
      this.settle();
    } catch (err) {
      await this.recover(err, this.retryOf(action));
    }

    this.track();
  }

  private settle(): void {
    const { isCatchingUp, steps } = this.state;
    const { canRedo, canUndo, leads } = this.saved;
    this.store.setState({ leads, locked: lockedOf(this.saved) });

    if (this.typing !== null || this.queue.length > 0) {
      return;
    }

    if (!isCatchingUp && !isSame(this.saved.steps, steps)) {
      this.show(this.saved);
      return;
    }

    this.hasNewer = this.future.length > 0 ? this.hasNewer : canRedo;
    this.hasOlder = this.past.length > 0 ? this.hasOlder : canUndo;
    this.store.setState({
      canRedo,
      canUndo,
      isCatchingUp: false,
      steps: isCatchingUp ? this.saved.steps : steps,
    });
  }

  private retryOf(action: SequenceAction): () => void {
    const { isCatchingUp, steps } = this.state;

    if (isCatchingUp && action.kind !== "change") {
      const { kind } = action;
      return () => this[kind]();
    }

    return () => this.change(steps);
  }

  private async recover(err: unknown, retry: () => void): Promise<void> {
    clearTimeout(this.typingTimer);
    this.isLost = true;
    this.queue = [];
    this.typing = null;
    this.store.setState({ isCatchingUp: true });
    const reason = outdatedText(err, this.saved.isEditing);
    const newest = reason === null ? null : await this.loadNewest();
    this.show(newest ?? this.saved);

    if (reason === null || newest === null) {
      this.retry = retry;
      this.input.onFailed(retry);
    } else {
      this.input.onOutdated(reason);
    }
  }

  private async loadNewest(): Promise<SequenceDto | null> {
    try {
      return await this.input.loadNewest();
    } catch {
      return null;
    }
  }

  private show(sequence: SequenceDto): void {
    this.saved = sequence;
    this.hasNewer = sequence.canRedo;
    this.hasOlder = sequence.canUndo;
    this.past.splice(0);
    this.future.splice(0);
    this.retry = null;
    this.store.setState(draftOf(sequence));
  }

  private async finish(): Promise<boolean> {
    this.flush();
    await this.turn;
    return !this.isLost;
  }

  private track(): void {
    if (this.isIdle) {
      this.stopTracking?.();
      this.stopTracking = null;
    } else {
      this.stopTracking ??= trackSave(() => this.finish());
    }
  }
}
