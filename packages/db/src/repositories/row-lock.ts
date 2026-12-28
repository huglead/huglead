export interface RowLock {
  id: string;
  updatedAt: Date;
}

export interface SeenRow extends RowLock {
  version?: number;
}

export function nextUpdatedAt(updatedAt: Date): Date {
  return new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
}

export function isNewVersion(data: object, columnsOutsideVersion: ReadonlySet<string>): boolean {
  return Object.entries(data).some(
    ([column, value]) => value !== undefined && !columnsOutsideVersion.has(column),
  );
}
