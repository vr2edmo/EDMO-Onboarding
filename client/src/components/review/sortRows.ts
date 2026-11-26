import type { RecordSummary } from '@tce/shared';

export type Sort = { id: string; desc: boolean };

const OWN_COLUMNS = new Set(['key', 'confidence', 'reviewStatus', 'page']);

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function valueOf(r: RecordSummary, id: string): unknown {
  return OWN_COLUMNS.has(id)
    ? r[id as 'key' | 'confidence' | 'reviewStatus' | 'page']
    : r.values[id];
}

/** Sorted copy of the rows. Lives outside the table so J/K can walk the same order. */
export function sortRows(rows: RecordSummary[], sort: Sort): RecordSummary[] {
  const dir = sort.desc ? -1 : 1;
  return [...rows].sort((a, b) => compare(valueOf(a, sort.id), valueOf(b, sort.id)) * dir);
}
