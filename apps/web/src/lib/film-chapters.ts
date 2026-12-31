const SEEK_ROUNDING_SECONDS = 0.05;

export function filmChapterAt(starts: readonly number[], seconds: number): number {
  return starts.findLastIndex((start) => seconds + SEEK_ROUNDING_SECONDS >= start);
}

export function filmChapterShare(start: number, end: number, seconds: number): number {
  return Math.min(1, Math.max(0, (seconds - start) / (end - start)));
}
