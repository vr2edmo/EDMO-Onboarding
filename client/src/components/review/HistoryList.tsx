import { AUDIT_ACTION_LABELS, FIELD_LABELS, type AuditEntry } from '@tce/shared';
import { useRecordHistory } from '../../api/records.ts';
import { Spinner } from '../ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../ui/States.tsx';
import { formatRelativeTime, formatValue } from '../../lib/format.ts';

function short(v: unknown): string {
  const text =
    v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : formatValue(v);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

function describe(e: AuditEntry): string {
  const label = e.field ? (FIELD_LABELS[e.field] ?? e.field) : null;
  switch (e.action) {
    case 'edit':
      return `edited ${label}`;
    case 'verify':
      return e.field ? `verified ${label}` : 'verified the record';
    case 'resolve_conflict':
      return `resolved the conflict on ${label}`;
    case 'add':
      return 'added the record';
    case 'delete':
      return 'deleted the record';
    case 'restore':
      return 'restored the record';
    default:
      return AUDIT_ACTION_LABELS[e.action].toLowerCase();
  }
}

/** The record's audit log, newest first: who did what, and the values before and after. */
export function HistoryList({
  institutionId,
  recordId,
}: {
  institutionId: string;
  recordId: string;
}) {
  const history = useRecordHistory(institutionId, recordId);
  if (history.isPending) return <Spinner label="Loading history" className="m-5" />;
  if (history.isError)
    return (
      <ErrorState error={history.error} onRetry={() => void history.refetch()} className="py-8" />
    );
  if (history.data.length === 0)
    return (
      <EmptyState
        title="No changes yet"
        description="Edits, verifications and conflict resolutions appear here with who made them and when."
        className="py-10"
      />
    );
  return (
    <ol className="divide-y divide-line-subtle">
      {history.data.map((e) => {
        const oldV = e.action === 'resolve_conflict' ? resolvedOld(e.oldValue) : e.oldValue;
        const showValues = e.action === 'edit' || e.action === 'resolve_conflict';
        return (
          <li key={e.id} className="px-5 py-3">
            <p className="type-body-sm text-ink">
              <span className="font-medium">{e.user.name}</span> {describe(e)}
            </p>
            {showValues ? (
              <p className="mt-0.5 type-body-sm text-ink-secondary">
                <span className="line-through decoration-ink-tertiary">{short(oldV)}</span>
                {' → '}
                <span className="font-medium text-ink">{short(e.newValue)}</span>
              </p>
            ) : null}
            <p
              className="mt-0.5 type-caption text-ink-tertiary"
              title={new Date(e.createdAt).toLocaleString()}
            >
              {AUDIT_ACTION_LABELS[e.action]} · {formatRelativeTime(e.createdAt)} · {e.user.email}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** A resolve entry stores `{ value, candidates }` as the old value; show the value that was kept or replaced. */
function resolvedOld(v: unknown): unknown {
  if (v && typeof v === 'object' && 'value' in v) return (v as { value: unknown }).value;
  return v;
}
