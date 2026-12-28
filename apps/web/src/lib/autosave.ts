import { httpStatus, time } from "@huglead/shared/constants";
import { hashKey } from "@tanstack/react-query";
import { createStore, type StoreApi } from "zustand/vanilla";
import { ApiError } from "./api-response";
import { inTurn } from "./turns";
import {
  hasAgreedToLeave,
  isAskingToLeave,
  trackSave,
  trackUnsavedForm,
  unsavedChangesStore,
} from "./unsaved-changes";

export const autosaveWait = {
  choice: time.ONE_SECOND,
  leaving: null,
  text: 5 * time.ONE_SECOND,
} as const;

const SAVED_VISIBLE_MS = 3 * time.ONE_SECOND;

const SAVED_FADE_MS = 200;

export type AutosavePhase = "fading" | "idle" | "saved" | "saving";

export type SuggestionPhase = "declined" | "none" | "taken" | "waiting";

export type AutosaveCheck<T> = { error: string; ok: false } | { ok: true; value: T };

export interface Edit<T> {
  before: T;
  mine: T;
  storedBefore: T;
  theirs: T;
}

export type Merge<T> = (edit: Edit<T>) => AutosaveCheck<T>;

export type Rebase<T> = (edit: Edit<T>) => Pick<Edit<T>, "before" | "mine">;

export interface FieldSaverInput<T> {
  failureText: (err: unknown) => string;
  isHeld?: boolean;
  merge?: Merge<T>;
  onFailedAfterLeaving: () => void;
  rebase?: Rebase<T>;
  save: (value: T, toStore: ((latest: T) => T | null) | null) => Promise<T>;
  savedValue: T;
  scope: string;
  validate?: (draft: T) => AutosaveCheck<T>;
  waitMs: number | null;
}

interface SentValue<T> {
  from: T;
  mine: T;
  value: T;
}

type FieldRules<T> = Pick<FieldSaverInput<T>, "isHeld" | "merge" | "validate">;

interface SentDraft<T> {
  draft: T;
  mine: T;
}

interface FieldState<T> {
  before: T;
  draft: T;
  failure: string | null;
  isFilled: boolean;
  isKept: boolean;
  isReasonShown: boolean;
  isSending: boolean;
  isSubmitted: boolean;
  isWaiting: boolean;
  lost: readonly SentValue<T>[];
  replaced: Pick<FieldState<T>, "before" | "draft" | "isKept" | "isReasonShown"> | null;
  saved: T;
  savedMark: Exclude<AutosavePhase, "saving">;
  storedBefore: T;
  suggestion: SuggestionPhase;
}

type Verdict<T> =
  | { kind: "held" }
  | { kind: "invalid"; reason: string }
  | { kind: "pending"; value: T }
  | { kind: "stored" };

interface FieldView {
  error: string | null;
  isFailed: boolean;
  isHeld: boolean;
  isOvertaken: boolean;
  isUnsaved: boolean;
  status: AutosavePhase;
}

export function isSame<T>(left: T, right: T): boolean {
  return hashKey([left]) === hashKey([right]);
}

function isRefusal(err: unknown): boolean {
  return err instanceof ApiError && err.status < httpStatus.INTERNAL_SERVER_ERROR;
}

class DoesNotFitError extends Error {}

function lastWriteWins<T>({ before, mine, theirs }: Edit<T>): AutosaveCheck<T> {
  return { ok: true, value: isSame(before, mine) ? theirs : mine };
}

function firstWriteWins<T>({ before, mine, theirs }: Edit<T>): AutosaveCheck<T> {
  return { ok: true, value: isSame(before, theirs) ? mine : theirs };
}

function replacing<T>(shown: T): Merge<T> {
  return ({ before, mine, theirs }) => ({
    ok: true,
    value: isSame(shown, theirs) || isSame(before, theirs) ? mine : theirs,
  });
}

function needsSubmit<T>({ isKept }: FieldState<T>, { isHeld = false }: FieldRules<T>): boolean {
  return isHeld || isKept;
}

function mergeOf<T>(state: FieldState<T>, rules: FieldRules<T>): Merge<T> | null {
  const { isFilled, isSubmitted, saved, suggestion } = state;

  if (suggestion === "taken") {
    return firstWriteWins;
  }

  if (rules.merge !== undefined) {
    return rules.merge;
  }

  if (needsSubmit(state, rules)) {
    return isSubmitted ? replacing(saved) : null;
  }

  return isFilled ? firstWriteWins : null;
}

function settledSuggestion<T>({
  before,
  draft,
  saved,
  suggestion,
}: FieldState<T>): SuggestionPhase {
  if (suggestion !== "taken") {
    return suggestion;
  }

  if (isSame(before, draft)) {
    return isSame(draft, saved) ? "taken" : "none";
  }

  return "declined";
}

function judge<T>(state: FieldState<T>, rules: FieldRules<T>): Verdict<T> {
  const { before, draft, isFilled, isSubmitted, lost, saved, storedBefore } = state;
  const { validate } = rules;
  const isSavedUnsure = lost.length > 0;
  const isUntouched = isSame(draft, before);

  if (isUntouched && !isSavedUnsure) {
    return { kind: "stored" };
  }

  const checked: AutosaveCheck<T> = (isFilled ? undefined : validate?.(draft)) ?? {
    ok: true,
    value: draft,
  };

  if (!checked.ok) {
    return isUntouched || isSame(draft, saved)
      ? { kind: "stored" }
      : { kind: "invalid", reason: checked.error };
  }

  const merge = mergeOf(state, rules) ?? lastWriteWins;
  const merged = merge({ before, mine: checked.value, storedBefore, theirs: saved });

  if (!merged.ok) {
    return { kind: "invalid", reason: merged.error };
  }

  if (isSame(merged.value, saved) && !isSavedUnsure) {
    return { kind: "stored" };
  }

  return needsSubmit(state, rules) && !isSubmitted
    ? { kind: "held" }
    : { kind: "pending", value: checked.value };
}

export function savableValue<T>(state: FieldState<T>, rules: FieldRules<T>): T {
  const { draft, saved } = state;
  const checked = rules.validate?.(draft) ?? { ok: true, value: draft };

  return checked.ok && judge(state, rules).kind !== "stored" ? checked.value : saved;
}

export function fieldView<T>(state: FieldState<T>, rules: FieldRules<T>): FieldView {
  const verdict = judge(state, rules);
  const { failure, isReasonShown, isSending, isWaiting, saved, savedMark, storedBefore } = state;
  const isHeld = verdict.kind === "held";
  const isInvalid = verdict.kind === "invalid";

  return {
    error: failure ?? (isInvalid && isReasonShown ? verdict.reason : null),
    isFailed: failure !== null && !isHeld,
    isHeld,
    isOvertaken: !isSending && verdict.kind !== "stored" && !isSame(storedBefore, saved),
    isUnsaved: isHeld || isInvalid || failure !== null,
    status: isSending || (isWaiting && verdict.kind === "pending") ? "saving" : savedMark,
  };
}

export class FieldSaver<T> {
  public readonly store: StoreApi<FieldState<T>>;
  private input: FieldSaverInput<T>;
  private hasSaved = false;
  private isAnswerDue = false;
  private isDue = false;
  private isInField = false;
  private isOnPage = false;
  private isOutrun = false;
  private isQueued = false;
  private known: T[] = [];
  private markTimer: ReturnType<typeof setTimeout> | undefined;
  private seen: T;
  private sent: SentValue<T> | null = null;
  private stopTrackingSave: (() => void) | null = null;
  private stopTrackingUnsaved: (() => void) | null = null;
  private turn = Promise.resolve();
  private waitTimer: ReturnType<typeof setTimeout> | undefined;

  public constructor(input: FieldSaverInput<T>) {
    this.input = input;
    this.seen = input.savedValue;
    this.store = createStore<FieldState<T>>()(() => ({
      before: input.savedValue,
      draft: input.savedValue,
      failure: null,
      isFilled: false,
      isKept: false,
      isReasonShown: false,
      isSending: false,
      isSubmitted: false,
      isWaiting: false,
      lost: [],
      replaced: null,
      saved: input.savedValue,
      savedMark: "idle",
      storedBefore: input.savedValue,
      suggestion: "none",
    }));
  }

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
      this.close();
    };
  }

  public update(input: FieldSaverInput<T>): void {
    const { savedValue } = input;
    const { isHeld: wasHeld = false } = this.input;
    this.input = input;

    if (wasHeld && input.isHeld !== true) {
      this.release(savedValue);
    } else if (!wasHeld && input.isHeld === true) {
      this.hasSaved = false;
      this.forgetFailureIfHeld();
    }

    if (isSame(this.seen, savedValue)) {
      return;
    }

    this.seen = savedValue;
    const place = this.known.findLastIndex((value) => isSame(value, savedValue));

    if (place !== -1 && place < this.known.length - 1) {
      return;
    }

    const { kind: earlier } = this.verdict;
    this.known = [];
    this.learn(savedValue);
    this.rebase();
    this.set({ isSubmitted: false });
    this.forgetFailureIfHeld();
    const { kind } = this.verdict;

    if (kind === "stored") {
      this.set({ failure: null });
      this.catchUp();
    } else if (kind === "pending" && earlier === "invalid" && this.state.isReasonShown) {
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
      isFilled: false,
      isReasonShown: false,
      isSubmitted: false,
      isWaiting: waitMs !== null,
      replaced: null,
      savedMark: "idle",
      suggestion: "none",
    });

    if (waitMs !== null) {
      this.waitTimer = setTimeout(() => void this.flush(), waitMs);
    }
  }

  public flush(): Promise<void> {
    const { kind } = this.verdict;
    const isPending = kind === "pending";
    const isSending = this.state.isSending || isPending;
    const failure = kind === "held" ? this.state.failure : null;

    clearTimeout(this.waitTimer);
    this.isDue = true;
    this.set({ failure, isReasonShown: kind === "invalid", isSending, isWaiting: false });
    this.catchUp();

    if (isSending && !this.isQueued) {
      this.isQueued = true;
      this.turn = inTurn(this.input.scope, () => this.takeTurn());
    }

    return this.turn;
  }

  public async finish(): Promise<boolean> {
    await this.flush();
    return this.verdict.kind === "stored";
  }

  public leave(): void {
    this.isInField = false;

    if (this.state.failure === null || !isAskingToLeave(unsavedChangesStore.getState())) {
      void this.flush();
    }
  }

  public fill(draft: T): void {
    const isTyped = needsSubmit(this.state, this.input) || this.state.suggestion === "waiting";
    this.change(draft, null);
    this.set({ isFilled: !isTyped });
    this.leave();
  }

  public suggest(value: T, over: T, isHeld = false, stored = over): void {
    if (this.isFree(value, over)) {
      this.set({ suggestion: "waiting" });
      void this.turn.then(() => this.takeSuggestion(value, over, isHeld, stored));
    } else {
      this.set({ suggestion: "declined" });
    }
  }

  public submit(): void {
    this.set({ isSubmitted: true });
    void this.flush();
  }

  private get state(): FieldState<T> {
    return this.store.getState();
  }

  private get verdict(): Verdict<T> {
    return judge(this.state, this.input);
  }

  private get isTyping(): boolean {
    return this.isInField && this.input.waitMs !== autosaveWait.choice;
  }

  private get dueValue(): { value: T } | null {
    const { verdict } = this;

    return this.isDue && this.state.failure === null && verdict.kind === "pending" ? verdict : null;
  }

  private release(savedValue: T): void {
    const isOvertaken = !isSame(this.state.storedBefore, savedValue);
    this.set({ isKept: !this.hasSaved || isOvertaken, isSubmitted: false });
    this.catchUp();

    if (this.isDue && this.verdict.kind === "pending") {
      void this.flush();
    }
  }

  private isFree(value: T, over: T): boolean {
    return isSame(savableValue(this.state, this.input), over) && !isSame(value, over);
  }

  private takeSuggestion(value: T, over: T, isHeld: boolean, stored: T): void {
    const { before, draft, isKept, isReasonShown, saved, suggestion } = this.state;

    if (suggestion !== "waiting") {
      return;
    }

    const { kind } = this.verdict;

    if (this.isOnPage && this.isFree(value, over) && kind !== "pending") {
      this.change(value, null);
      this.set({
        before: isSame(saved, stored) ? saved : before,
        isKept: isKept || isHeld,
        replaced: { before, draft, isKept: kind === "held", isReasonShown },
        suggestion: "taken",
      });
      this.leave();
    } else {
      this.set({ suggestion: "declined" });
    }
  }

  private forgetFailureIfHeld(): void {
    if (this.state.failure !== null && this.verdict.kind === "held") {
      this.isDue = true;
      this.set({ failure: null });
    }
  }

  private declineSuggestion(): void {
    this.set({ ...this.state.replaced, replaced: null, suggestion: "declined" });
  }

  private close(): void {
    const isGivenUp = hasAgreedToLeave(unsavedChangesStore.getState());
    const { kind } = this.verdict;
    this.isOnPage = false;

    if (isGivenUp) {
      this.sendPending();
    } else {
      if (kind === "invalid" || kind === "held") {
        this.input.onFailedAfterLeaving();
      }

      void this.flush();
    }

    this.track();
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
    const merge = mergeOf(this.state, this.input);
    this.isAnswerDue = true;
    this.isDue = false;
    this.isOutrun = false;
    this.sent = merge === null ? { from: saved, mine, value: mine } : null;

    try {
      const answer = await this.input.save(
        mine,
        merge === null ? null : (latest) => this.toStore(mine, latest, merge),
      );
      this.handleSaved(answer, { draft, mine });
    } catch (err) {
      this.handleFailure(err, draft);
    } finally {
      this.isAnswerDue = false;
      this.sent = null;
      this.rebase();
    }
  }

  private toStore(mine: T, latest: T, merge: Merge<T>): T | null {
    this.sent = null;
    this.remember(latest);
    this.learn(latest);
    const { before, storedBefore } = this.state;
    const merged = merge({ before, mine, storedBefore, theirs: latest });

    if (!merged.ok) {
      throw new DoesNotFitError(merged.error);
    }

    this.isOutrun =
      merge === firstWriteWins
        ? !isSame(before, latest)
        : this.input.merge === undefined && !isSame(merged.value, mine);
    this.sent = { from: latest, mine, value: merged.value };

    return isSame(merged.value, latest) ? null : merged.value;
  }

  private remember(stored: T): void {
    this.known = isSame(stored, this.seen)
      ? []
      : [...this.known.filter((earlier) => !isSame(earlier, stored)), stored];
  }

  private isStoredIn(saved: T, { from, value }: SentValue<T>): boolean {
    const again = this.input.merge?.({
      before: from,
      mine: value,
      storedBefore: value,
      theirs: saved,
    });
    return isSame(saved, again?.ok === true ? again.value : value);
  }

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

  private rebase(): void {
    const { before, draft, saved, storedBefore } = this.state;
    const { rebase } = this.input;

    if (rebase !== undefined && !this.isAnswerDue) {
      const next = rebase({ before, mine: draft, storedBefore, theirs: saved });
      this.set({ before: next.before, draft: next.mine });
    }
  }

  private catchUp(): void {
    const { before, isSending, saved } = this.state;
    const isWanted = !this.isInField || (!this.isTyping && !isSame(before, saved));

    if (this.verdict.kind === "stored" && !isSending && isWanted) {
      this.showSaved();
    }
  }

  private showSaved(): void {
    const suggestion = settledSuggestion(this.state);

    if (suggestion === "declined" && this.state.suggestion === "taken") {
      this.declineSuggestion();

      if (this.verdict.kind !== "stored") {
        return;
      }
    }

    const { saved } = this.state;
    this.set({ before: saved, draft: saved, isKept: false, storedBefore: saved, suggestion });
  }

  private handleSaved(answer: T, { draft, mine }: SentDraft<T>): void {
    const { sent } = this;
    const { isFilled, saved, suggestion } = this.state;

    const isAskedAgain = needsSubmit(this.state, this.input);

    if (this.isOutrun && (isAskedAgain || isFilled || suggestion !== "none")) {
      this.set({ isSubmitted: false });

      if (isAskedAgain && !this.isOnPage) {
        this.input.onFailedAfterLeaving();
      }

      return;
    }

    this.hasSaved = true;

    if (sent === null) {
      this.known = [...this.known, answer, saved];
    } else {
      this.remember(answer);
    }

    this.set({
      before: mine,
      isKept: false,
      lost: [],
      saved: sent === null ? saved : answer,
      storedBefore: answer,
    });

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

      const { kind } = this.verdict;

      if (this.state.draft !== draft || kind === "stored") {
        return;
      }

      this.set({ failure, isSubmitted: false });

      if (kind === "held") {
        this.forgetFailureIfHeld();
      }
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
      this.stopTrackingSave ??= trackSave(() => this.finish());
    } else {
      this.stopTrackingSave?.();
      this.stopTrackingSave = null;
    }

    if (this.isOnPage && fieldView(this.state, this.input).isUnsaved) {
      this.stopTrackingUnsaved ??= trackUnsavedForm();
    } else {
      this.stopTrackingUnsaved?.();
      this.stopTrackingUnsaved = null;
    }
  }
}
