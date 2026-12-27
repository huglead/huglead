import { httpStatus, time } from "@huglead/shared/constants";
import { hashKey } from "@tanstack/react-query";
import { createStore, type StoreApi } from "zustand/vanilla";
import { ApiError } from "./api-response";
import { inTurn } from "./turns";
import { trackSave } from "./unsaved-changes";

// How long a change waits before it is sent. `leaving` never sends while the user is in the field.
export const autosaveWait = {
  choice: time.ONE_SECOND,
  leaving: null,
  text: 5 * time.ONE_SECOND,
} as const;

const SAVED_VISIBLE_MS = 3 * time.ONE_SECOND;

const SAVED_FADE_MS = 200;

export type AutosavePhase = "fading" | "idle" | "saved" | "saving";

export type AutosaveCheck<T> = { error: string; ok: false } | { ok: true; value: T };

export interface Edit<T> {
  // What the person started from.
  before: T;
  mine: T;
  // What was stored then: more than the person saw, when their last save was merged.
  storedBefore: T;
  // What is stored now.
  theirs: T;
}

export type Merge<T> = (edit: Edit<T>) => AutosaveCheck<T>;

export interface FieldSaverInput<T> {
  failureText: (err: unknown) => string;
  // For a value that several editors add to. Without it the last write wins.
  merge?: Merge<T>;
  onFailedAfterLeaving: () => void;
  // `toStore` takes the value stored right before the save, and gives what to store instead of
  // `value`: null for nothing. It throws when the two do not fit together.
  save: (value: T, toStore: (latest: T) => T | null) => Promise<T>;
  savedValue: T;
  scope: string;
  validate?: (draft: T) => AutosaveCheck<T>;
  waitMs: number | null;
}

interface SentValue<T> {
  // What was stored when it was sent, and what was to be stored instead.
  from: T;
  mine: T;
  value: T;
}

type FieldRules<T> = Pick<FieldSaverInput<T>, "merge" | "validate">;

interface SentDraft<T> {
  draft: T;
  mine: T;
}

interface FieldState<T> {
  // What the draft was made from. `saved` moves on when others save, this does not.
  before: T;
  draft: T;
  failure: string | null;
  isReasonShown: boolean;
  isSending: boolean;
  isWaiting: boolean;
  // Saves whose answer got lost: any of them may have been stored.
  lost: readonly SentValue<T>[];
  saved: T;
  savedMark: Exclude<AutosavePhase, "saving">;
  // `saved` as it was when `before` was set.
  storedBefore: T;
}

type Verdict<T> =
  { kind: "invalid"; reason: string } | { kind: "pending"; value: T } | { kind: "stored" };

interface FieldView {
  error: string | null;
  isFailed: boolean;
  isUnsaved: boolean;
  status: AutosavePhase;
}

function isSame<T>(left: T, right: T): boolean {
  return hashKey([left]) === hashKey([right]);
}

// Anything but a refusal may have been stored before its answer got lost.
function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.status < httpStatus.INTERNAL_SERVER_ERROR;
}

class DoesNotFitError extends Error {}

function lastWriteWins<T>({ before, mine, theirs }: Edit<T>): AutosaveCheck<T> {
  return { ok: true, value: isSame(before, mine) ? theirs : mine };
}

function judge<T>(
  { before, draft, lost, saved, storedBefore }: FieldState<T>,
  { merge = lastWriteWins, validate }: FieldRules<T>,
): Verdict<T> {
  const isSavedUnsure = lost.length > 0;
  const isUntouched = isSame(draft, before);

  if (isUntouched && !isSavedUnsure) {
    return { kind: "stored" };
  }

  const checked: AutosaveCheck<T> = validate?.(draft) ?? { ok: true, value: draft };

  if (!checked.ok) {
    return isUntouched || isSame(draft, saved)
      ? { kind: "stored" }
      : { kind: "invalid", reason: checked.error };
  }

  const merged = merge({ before, mine: checked.value, storedBefore, theirs: saved });

  if (!merged.ok) {
    return { kind: "invalid", reason: merged.error };
  }

  return isSame(merged.value, saved) && !isSavedUnsure
    ? { kind: "stored" }
    : { kind: "pending", value: checked.value };
}

export function fieldView<T>(state: FieldState<T>, rules: FieldRules<T>): FieldView {
  const verdict = judge(state, rules);
  const { failure, isReasonShown, isSending, isWaiting, savedMark } = state;
  const isInvalid = verdict.kind === "invalid";

  return {
    error: failure ?? (isInvalid && isReasonShown ? verdict.reason : null),
    isFailed: failure !== null,
    isUnsaved: isInvalid || failure !== null,
    status: isSending || (isWaiting && verdict.kind === "pending") ? "saving" : savedMark,
  };
}

// Saves one field by itself. `useAutosave` ties it to a component.
export class FieldSaver<T> {
  public readonly store: StoreApi<FieldState<T>>;
  private input: FieldSaverInput<T>;
  private isDue = false;
  private isInField = false;
  private isOnPage = false;
  private isQueued = false;
  // The stored values this field learned of by itself, before the page shows them.
  private known: T[] = [];
  private markTimer: ReturnType<typeof setTimeout> | undefined;
  private seen: T;
  // The save on its way, until its answer or a newer stored value tells that it is stored.
  private sent: SentValue<T> | null = null;
  private stopTracking: (() => void) | null = null;
  private turn = Promise.resolve();
  private waitTimer: ReturnType<typeof setTimeout> | undefined;

  public constructor(input: FieldSaverInput<T>) {
    this.input = input;
    this.seen = input.savedValue;
    this.store = createStore<FieldState<T>>()(() => ({
      before: input.savedValue,
      draft: input.savedValue,
      failure: null,
      isReasonShown: false,
      isSending: false,
      isWaiting: false,
      lost: [],
      saved: input.savedValue,
      savedMark: "idle",
      storedBefore: input.savedValue,
    }));
  }

  // Follows the page: call the returned function when the user leaves it.
  public open(): () => void {
    const listeners = new AbortController();

    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          this.sendPending();
        }
      },
      { signal: listeners.signal },
    );
    this.isOnPage = true;
    this.track();

    return () => {
      listeners.abort();
      this.isOnPage = false;
      this.sendPending();
      this.track();
    };
  }

  public update(input: FieldSaverInput<T>): void {
    const { savedValue } = input;
    this.input = input;

    if (isSame(this.seen, savedValue)) {
      return;
    }

    this.seen = savedValue;
    const place = this.known.findLastIndex((value) => isSame(value, savedValue));

    // An answer read before this field's last save says nothing new.
    if (place !== -1 && place < this.known.length - 1) {
      return;
    }

    const { kind: earlier } = this.verdict;
    this.known = [];
    this.learn(savedValue);
    const { kind } = this.verdict;

    if (kind === "stored") {
      this.set({ failure: null });
      this.catchUp();
    } else if (kind === "pending" && earlier === "invalid" && this.state.isReasonShown) {
      // Others made room for what did not fit.
      void this.flush();
    }
  }

  public change(draft: T, waitMs = this.input.waitMs): void {
    clearTimeout(this.waitTimer);
    clearTimeout(this.markTimer);
    this.isDue = false;
    this.isInField = true;
    this.set({
      draft,
      failure: null,
      isReasonShown: false,
      isWaiting: waitMs !== null,
      savedMark: "idle",
    });

    if (waitMs !== null) {
      this.waitTimer = setTimeout(() => void this.flush(), waitMs);
    }
  }

  // Sends what is pending now, also after a failure. Resolves once it is answered.
  public flush(): Promise<void> {
    const { kind } = this.verdict;
    const isPending = kind === "pending";
    const isSending = this.state.isSending || isPending;

    clearTimeout(this.waitTimer);
    this.isDue = true;
    this.set({ failure: null, isReasonShown: kind === "invalid", isSending, isWaiting: false });
    this.catchUp();

    if (isSending && !this.isQueued) {
      this.isQueued = true;
      this.turn = inTurn(this.input.scope, () => this.takeTurn());
    }

    return this.turn;
  }

  // Sends what is pending, and tidies the text now that the user is out of the field.
  public leave(): void {
    this.isInField = false;
    void this.flush();
  }

  private get state(): FieldState<T> {
    return this.store.getState();
  }

  private get verdict(): Verdict<T> {
    return judge(this.state, this.input);
  }

  // A choice is over with the click, a text only when the user leaves the field.
  private get isTyping(): boolean {
    return this.isInField && this.input.waitMs !== autosaveWait.choice;
  }

  // What was typed since the last flush waits for the next one.
  private get dueValue(): { value: T } | null {
    const { verdict } = this;

    return this.isDue && this.state.failure === null && verdict.kind === "pending" ? verdict : null;
  }

  private sendPending(): void {
    if (this.state.failure === null) {
      void this.flush();
    }
  }

  private async takeTurn(): Promise<void> {
    const due = this.dueValue;
    this.isQueued = false;

    if (due !== null) {
      await this.send(due.value);
    }

    this.set({ isSending: this.isQueued });
    this.catchUp();
  }

  private async send(mine: T): Promise<void> {
    const { draft, saved } = this.state;
    this.isDue = false;
    this.sent = this.input.merge === undefined ? { from: saved, mine, value: mine } : null;

    try {
      const answer = await this.input.save(mine, (latest) => this.toStore(mine, latest));
      this.handleSaved(answer, { draft, mine });
    } catch (err) {
      this.handleFailure(err, draft);
    } finally {
      this.sent = null;
    }
  }

  private toStore(mine: T, latest: T): T | null {
    const { merge = lastWriteWins } = this.input;

    this.remember(latest);
    this.learn(latest);
    const { before, storedBefore } = this.state;
    const merged = merge({ before, mine, storedBefore, theirs: latest });

    if (!merged.ok) {
      throw new DoesNotFitError(merged.error);
    }

    this.sent = { from: latest, mine, value: merged.value };
    return isSame(merged.value, latest) ? null : merged.value;
  }

  private remember(stored: T): void {
    this.known = isSame(stored, this.seen)
      ? []
      : [...this.known.filter((earlier) => !isSame(earlier, stored)), stored];
  }

  // In a list, others may have changed more since.
  private isStoredIn(saved: T, { from, value }: SentValue<T>): boolean {
    const again = this.input.merge?.({
      before: from,
      mine: value,
      storedBefore: value,
      theirs: saved,
    });
    return isSame(saved, again?.ok === true ? again.value : value);
  }

  // Takes a stored value that was just read, which also tells what became of the saves that have
  // no answer.
  private learn(saved: T): void {
    const { lost } = this.state;
    const unanswered = this.sent === null ? lost : [...lost, this.sent];
    const stored = unanswered.findLast((sent) => this.isStoredIn(saved, sent));

    if (stored === this.sent) {
      this.sent = null;
    }

    this.set({
      lost: [],
      saved,
      ...(stored === undefined ? {} : { before: stored.mine, storedBefore: saved }),
    });
  }

  // Shows what is stored, once the user has nothing of their own in the field. While a save is on
  // its way it is still made from what the field showed, so nothing changes under it.
  private catchUp(): void {
    const { before, isSending, saved } = this.state;
    const isWanted = !this.isInField || (!this.isTyping && !isSame(before, saved));

    if (this.verdict.kind === "stored" && !isSending && isWanted) {
      this.showSaved();
    }
  }

  private showSaved(): void {
    const { saved } = this.state;
    this.set({ before: saved, draft: saved, storedBefore: saved });
  }

  private handleSaved(answer: T, { draft, mine }: SentDraft<T>): void {
    const { sent } = this;
    const { saved } = this.state;

    if (sent === null) {
      // The page already had a newer stored value, and falls back to this answer for a moment.
      this.known = [...this.known, answer, saved];
    } else {
      this.remember(answer);
    }

    this.set({
      before: mine,
      lost: [],
      saved: sent === null ? saved : answer,
      storedBefore: answer,
    });

    // What the server itself changed shows at once, also while the user is in the field.
    if (sent !== null && !isSame(answer, sent.value) && isSame(this.state.draft, draft)) {
      this.showSaved();
    }

    if (this.isOnPage && this.verdict.kind === "stored") {
      this.showSavedMark();
    }
  }

  private handleFailure(err: unknown, draft: T): void {
    if (err instanceof DoesNotFitError) {
      this.set({ isReasonShown: isSame(this.state.draft, draft) });
    } else {
      const failure = this.input.failureText(err);
      const { lost } = this.state;
      this.set({ lost: this.sent === null || isRefusal(err) ? lost : [...lost, this.sent] });

      // An edit made since goes out by itself, also one back to the same list.
      if (this.state.draft !== draft || this.verdict.kind === "stored") {
        return;
      }

      this.set({ failure });
    }

    if (!this.isOnPage) {
      this.input.onFailedAfterLeaving();
    }
  }

  private showSavedMark(): void {
    clearTimeout(this.markTimer);
    this.set({ savedMark: "saved" });
    this.markTimer = setTimeout(() => {
      this.set({ savedMark: "fading" });
      this.markTimer = setTimeout(() => this.set({ savedMark: "idle" }), SAVED_FADE_MS);
    }, SAVED_VISIBLE_MS);
  }

  private set(changes: Partial<FieldState<T>>): void {
    this.store.setState(changes);
    this.track();
  }

  private track(): void {
    if (this.state.isSending || (this.isOnPage && this.verdict.kind === "pending")) {
      this.stopTracking ??= trackSave(() => this.flush());
    } else {
      this.stopTracking?.();
      this.stopTracking = null;
    }
  }
}
