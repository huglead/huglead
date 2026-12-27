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

// How long a change waits before it is sent. `leaving` never sends while the user is in the field.
export const autosaveWait = {
  choice: time.ONE_SECOND,
  leaving: null,
  text: 5 * time.ONE_SECOND,
} as const;

const SAVED_VISIBLE_MS = 3 * time.ONE_SECOND;

const SAVED_FADE_MS = 200;

export type AutosavePhase = "fading" | "idle" | "saved" | "saving";

// What became of a suggestion for the field. `waiting`: the user's own last change is saved first.
// `taken`: the field shows it, stored or on its way. `declined`: it was not stored, because there
// was something else. `none`: there was none, or somebody changed the field since.
export type SuggestionPhase = "declined" | "none" | "taken" | "waiting";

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
  // Saving this value starts more than a save, so only `submit` sends it.
  isHeld?: boolean;
  // For a value that several editors add to. Without it the last write wins.
  merge?: Merge<T>;
  onFailedAfterLeaving: () => void;
  // `toStore` takes the value stored right before the save, and gives what to store instead of
  // `value`: null for nothing. It throws when the two do not fit together. Without it `value` is
  // stored whatever is there.
  save: (value: T, toStore: ((latest: T) => T | null) | null) => Promise<T>;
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

type FieldRules<T> = Pick<FieldSaverInput<T>, "isHeld" | "merge" | "validate">;

interface SentDraft<T> {
  draft: T;
  mine: T;
}

interface FieldState<T> {
  // What the draft was made from. `saved` moves on when others save, this does not.
  before: T;
  draft: T;
  failure: string | null;
  // The draft was put in by `fill`.
  isFilled: boolean;
  // The reason to hold it is gone, but it still waits for `submit`.
  isKept: boolean;
  isReasonShown: boolean;
  isSending: boolean;
  isSubmitted: boolean;
  isWaiting: boolean;
  // Saves whose answer got lost: any of them may have been stored.
  lost: readonly SentValue<T>[];
  // What a suggestion took the place of on the screen, and whether that was held.
  replaced: Pick<FieldState<T>, "before" | "draft" | "isKept" | "isReasonShown"> | null;
  saved: T;
  savedMark: Exclude<AutosavePhase, "saving">;
  // `saved` as it was when `before` was set.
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
  // Others stored a value since the user began this one, which is not stored.
  isOvertaken: boolean;
  isUnsaved: boolean;
  status: AutosavePhase;
}

export function isSame<T>(left: T, right: T): boolean {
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

// For a value that nobody typed: whatever others stored since the page heard of it stays.
function firstWriteWins<T>({ before, mine, theirs }: Edit<T>): AutosaveCheck<T> {
  return { ok: true, value: isSame(before, theirs) ? mine : theirs };
}

// For a held value that the user sends: they agreed to replace what the page showed as stored, and
// what they started from, which is their own last save when its answer got lost.
function replacing<T>(shown: T): Merge<T> {
  return ({ before, mine, theirs }) => ({
    ok: true,
    value: isSame(shown, theirs) || isSame(before, theirs) ? mine : theirs,
  });
}

// Whether the value is sent by `submit` only.
function needsSubmit<T>({ isKept }: FieldState<T>, { isHeld = false }: FieldRules<T>): boolean {
  return isHeld || isKept;
}

// Null when the last write wins, whatever is stored.
function mergeOf<T>(state: FieldState<T>, rules: FieldRules<T>): Merge<T> | null {
  const { isFilled, isSubmitted, saved, suggestion } = state;

  if (suggestion === "taken") {
    return firstWriteWins;
  }

  if (rules.merge !== undefined) {
    return rules.merge;
  }

  // What waits for the user is never given up for what others store.
  if (needsSubmit(state, rules)) {
    return isSubmitted ? replacing(saved) : null;
  }

  return isFilled ? firstWriteWins : null;
}

// What became of the suggestion once the field has nothing of its own left to store, and what is
// stored takes its place.
function settledSuggestion<T>({
  before,
  draft,
  saved,
  suggestion,
}: FieldState<T>): SuggestionPhase {
  if (suggestion !== "taken") {
    return suggestion;
  }

  // Once it is stored, the field is made from it. Whatever is stored later is a change of it.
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

// The draft as it is saved, or what is stored: when it can't be, or has nothing of the user's own,
// also while they are still in a field that others changed.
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
    // Trying again sends nothing that is held.
    isFailed: failure !== null && !isHeld,
    isHeld,
    isOvertaken: !isSending && verdict.kind !== "stored" && !isSame(storedBefore, saved),
    isUnsaved: isHeld || isInvalid || failure !== null,
    status: isSending || (isWaiting && verdict.kind === "pending") ? "saving" : savedMark,
  };
}

// Saves one field by itself. `useAutosave` ties it to a component.
export class FieldSaver<T> {
  public readonly store: StoreApi<FieldState<T>>;
  private input: FieldSaverInput<T>;
  // Whether the user's own value was stored since the field was held.
  private hasSaved = false;
  private isDue = false;
  private isInField = false;
  private isOnPage = false;
  // Whether others were first with the suggestion on its way, so that nothing of it was stored.
  private isOutrun = false;
  private isQueued = false;
  // The stored values this field learned of by itself, before the page shows them.
  private known: T[] = [];
  private markTimer: ReturnType<typeof setTimeout> | undefined;
  private seen: T;
  // The save on its way, until its answer or a newer stored value tells that it is stored.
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

    // An answer read before this field's last save says nothing new.
    if (place !== -1 && place < this.known.length - 1) {
      return;
    }

    const { kind: earlier } = this.verdict;
    this.known = [];
    this.learn(savedValue);
    // The user asked to save it in the place of another value.
    this.set({ isSubmitted: false });
    this.forgetFailureIfHeld();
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

  // Sends what is pending now, also after a failure. Resolves once it is answered.
  public flush(): Promise<void> {
    const { kind } = this.verdict;
    const isPending = kind === "pending";
    const isSending = this.state.isSending || isPending;
    // Nothing is tried again while it is held.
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

  // Sends what is pending now, and resolves to whether everything is stored.
  public async finish(): Promise<boolean> {
    await this.flush();
    return this.verdict.kind === "stored";
  }

  // Sends what is pending, and tidies the text now that the user is out of the field.
  public leave(): void {
    this.isInField = false;

    // The question about a failed value takes the focus, and stays until it is answered.
    if (this.state.failure === null || !isAskingToLeave(unsavedChangesStore.getState())) {
      void this.flush();
    }
  }

  // Goes back to a value from before, but not over what others stored since. It may be one that
  // `validate` asks the user to change, because it was stored before. In the place of a held value,
  // which was never stored, or of a suggestion that is not there yet, it is what the user typed.
  public fill(draft: T): void {
    const isTyped = needsSubmit(this.state, this.input) || this.state.suggestion === "waiting";
    this.change(draft, null);
    this.set({ isFilled: !isTyped });
    this.leave();
  }

  // Saves a value that nobody chose. It takes the place of `over` only, what the field had when it
  // was asked for: neither of what the user made of the field since, nor of what others store
  // before it. `isHeld` is for one that was asked for while the field was held, and `stored` is
  // what the page showed as stored then, for a field that had something else.
  public suggest(value: T, over: T, isHeld = false, stored = over): void {
    if (this.isFree(value, over)) {
      this.set({ suggestion: "waiting" });
      void this.turn.then(() => this.takeSuggestion(value, over, isHeld, stored));
    } else {
      this.set({ suggestion: "declined" });
    }
  }

  // Sends a value that is held, once: when that fails, it is held again.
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

  // A choice is over with the click, a text only when the user leaves the field.
  private get isTyping(): boolean {
    return this.isInField && this.input.waitMs !== autosaveWait.choice;
  }

  // What was typed since the last flush waits for the next one.
  private get dueValue(): { value: T } | null {
    const { verdict } = this;

    return this.isDue && this.state.failure === null && verdict.kind === "pending" ? verdict : null;
  }

  // What was typed was never meant to go out without `submit`. Once the user's own value is stored,
  // later edits of it are like any other, until others store one.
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

    // The user's own change stays when it could not be saved.
    if (this.isOnPage && this.isFree(value, over) && kind !== "pending") {
      this.change(value, null);
      this.set({
        // What others had stored by then is no change since.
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

  // Others stored a value since, or gave a reason to hold this one, and the page tells of that. It
  // is due as before, should it go out again.
  private forgetFailureIfHeld(): void {
    if (this.state.failure !== null && this.verdict.kind === "held") {
      this.isDue = true;
      this.set({ failure: null });
    }
  }

  // Others were first, so the field is as if the suggestion had never come.
  private declineSuggestion(): void {
    this.set({ ...this.state.replaced, replaced: null, suggestion: "declined" });
  }

  // Whoever was asked, and left, has given up what is not saved. Nobody was asked about what went
  // wrong only after the click on a link, so that is tried again, unless it is held, and told.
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
      this.sent = null;
    }
  }

  // `merge` is that of `mine`: the user may have made the field their own since.
  private toStore(mine: T, latest: T, merge: Merge<T>): T | null {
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
    const suggestion = settledSuggestion(this.state);

    if (suggestion === "declined" && this.state.suggestion === "taken") {
      this.declineSuggestion();

      // What the user had written before it, and never stored, is back.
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

    // The field has nothing of what was not stored, unless the user went on from it. A value that
    // they sent is held again, because they have not seen the one that is stored.
    if (this.isOutrun && (isAskedAgain || isFilled || suggestion !== "none")) {
      this.set({ isSubmitted: false });

      if (isAskedAgain && !this.isOnPage) {
        this.input.onFailedAfterLeaving();
      }

      return;
    }

    this.hasSaved = true;

    if (sent === null) {
      // The page already had a newer stored value, and falls back to this answer for a moment.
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

      const { kind } = this.verdict;

      // An edit made since goes out by itself, also one back to the same list.
      if (this.state.draft !== draft || kind === "stored") {
        return;
      }

      this.set({ failure, isSubmitted: false });

      // It was held before the answer came.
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

  // Both at once: a page that saw the edit neither saving nor unsaved might take it off the screen.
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
