const ROWS_AT_ONCE = 10;

interface RowPage {
  after: string;
  limit: number;
}

export async function forEachRow<T extends { id: string }>(
  list: (page: RowPage) => Promise<T[]>,
  run: (row: T) => Promise<void>,
): Promise<void> {
  let after = "";
  let listed = ROWS_AT_ONCE;

  while (listed === ROWS_AT_ONCE) {
    const rows = await list({ after, limit: ROWS_AT_ONCE });
    await Promise.all(rows.map(run));
    after = rows.at(-1)?.id ?? after;
    listed = rows.length;
  }
}
