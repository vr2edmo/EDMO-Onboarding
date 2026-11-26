import { useState } from 'react';
import { Link } from 'react-router';
import { ScrollText } from 'lucide-react';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABELS,
  FIELD_LABELS,
  ROLE_LABELS,
  type AuditAction,
  type AuditEntry,
} from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useAuditLog } from '../api/audit.ts';
import { useInstitutionUsers } from '../api/institutions.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { Select } from '../components/ui/Input.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { formatValue } from '../lib/format.ts';

const tones: Partial<Record<AuditAction, BadgeTone>> = {
  login_failed: 'warning',
  delete: 'error',
  user_update: 'info',
  user_create: 'info',
  institution_update: 'info',
  institution_create: 'info',
  view_as_start: 'warning',
  view_as_end: 'warning',
  go_live: 'success',
  go_live_check: 'info',
  checklist_update: 'info',
};

function short(v: unknown): string {
  const text =
    v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : formatValue(v);
  return text.length > 100 ? `${text.slice(0, 97)}…` : text;
}

/** What happened, in one line, with the target linked where there is a screen for it. */
function Describe({ entry, base }: { entry: AuditEntry; base: string }) {
  const t = entry.target;
  if (t.type === 'record' && entry.recordId && entry.bucket) {
    const field = entry.field ? ` · ${FIELD_LABELS[entry.field] ?? entry.field}` : '';
    return (
      <>
        <Link
          to={`${base}/review?bucket=${entry.bucket}&record=${entry.recordId}`}
          className="font-medium text-ink-brand hover:underline"
        >
          {t.label || 'record'}
        </Link>
        <span className="text-ink-secondary">{field}</span>
      </>
    );
  }
  if (t.type === 'session') return <span className="text-ink-secondary">session</span>;
  return <span className="font-medium text-ink">{t.label}</span>;
}

function Values({ entry }: { entry: AuditEntry }) {
  const isObject = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (entry.action === 'login' || entry.action === 'logout' || entry.action === 'login_failed') {
    return null;
  }
  if (isObject(entry.oldValue) && isObject(entry.newValue)) {
    const before = entry.oldValue as Record<string, unknown>;
    const after = entry.newValue as Record<string, unknown>;
    return (
      <ul className="mt-1 flex flex-col gap-0.5 type-body-sm text-ink-secondary">
        {Object.keys(after).map((k) => (
          <li key={k}>
            <span className="text-ink-tertiary">{FIELD_LABELS[k] ?? k}:</span>{' '}
            {k in before ? (
              <>
                <span className="line-through decoration-ink-tertiary">{short(before[k])}</span>
                {' → '}
              </>
            ) : null}
            <span className="font-medium text-ink">{short(after[k])}</span>
          </li>
        ))}
      </ul>
    );
  }
  if (entry.action === 'edit' || entry.action === 'resolve_conflict') {
    const oldV =
      isObject(entry.oldValue) && 'value' in (entry.oldValue as object)
        ? (entry.oldValue as { value: unknown }).value
        : entry.oldValue;
    return (
      <p className="mt-1 type-body-sm text-ink-secondary">
        <span className="line-through decoration-ink-tertiary">{short(oldV)}</span>
        {' → '}
        <span className="font-medium text-ink">{short(entry.newValue)}</span>
      </p>
    );
  }
  if (entry.newValue !== null && entry.newValue !== undefined && !isObject(entry.newValue)) {
    return <p className="mt-1 type-body-sm text-ink-secondary">{short(entry.newValue)}</p>;
  }
  if (isObject(entry.newValue)) {
    const after = entry.newValue as Record<string, unknown>;
    const keys = Object.keys(after).filter((k) => k !== 'ip');
    if (keys.length === 0) return null;
    return (
      <p className="mt-1 type-body-sm text-ink-secondary">
        {keys.map((k) => `${FIELD_LABELS[k] ?? k}: ${short(after[k])}`).join(' · ')}
      </p>
    );
  }
  return null;
}

const timeFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function AuditPage() {
  const ws = useWorkspace();
  const base = `/w/${ws.id}`;
  const [action, setAction] = useState<AuditAction | ''>('');
  const [userId, setUserId] = useState('');
  const users = useInstitutionUsers(ws.id);
  const log = useAuditLog(ws.id, { action, userId });
  const entries = log.data?.pages.flatMap((p) => p.entries) ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Audit log"
        description="Everything that happened in this account: sign-ins, team and profile changes, and every catalog edit and verification, with who did it and when."
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <label className="flex items-center gap-2 type-body-sm text-ink-secondary">
            Action
            <Select
              value={action}
              onChange={(e) => setAction(e.target.value as AuditAction | '')}
              className="h-8 w-48"
            >
              <option value="">All actions</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {AUDIT_ACTION_LABELS[a]}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex items-center gap-2 type-body-sm text-ink-secondary">
            Person
            <Select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="h-8 w-56"
              disabled={!users.data}
            >
              <option value="">Anyone</option>
              {(users.data ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </label>
          <span className="ml-auto type-body-sm text-ink-tertiary">
            EDMO staff actions in this account appear here too.
          </span>
        </div>

        {log.isPending ? (
          <div className="flex justify-center py-16">
            <Spinner label="Loading audit log" />
          </div>
        ) : log.isError ? (
          <ErrorState error={log.error} onRetry={() => void log.refetch()} />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<ScrollText aria-hidden />}
            title="Nothing logged yet"
            description="Sign-ins, profile and team changes and catalog review actions will appear here."
          />
        ) : (
          <>
            <ol className="divide-y divide-line-subtle">
              {entries.map((e) => (
                <li key={e.id} className="flex gap-4 px-5 py-3">
                  <time
                    dateTime={e.createdAt}
                    title={new Date(e.createdAt).toLocaleString()}
                    className="w-28 shrink-0 pt-0.5 type-body-sm text-ink-tertiary"
                  >
                    {timeFormatter.format(new Date(e.createdAt))}
                  </time>
                  <div className="w-36 shrink-0 pt-0.5">
                    <Badge tone={tones[e.action] ?? 'neutral'}>
                      {AUDIT_ACTION_LABELS[e.action]}
                    </Badge>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="type-body-md text-ink">
                      <span className="font-medium">{e.user.name}</span>
                      {e.user.role ? (
                        <span className="ml-1.5 type-body-sm text-ink-tertiary">
                          {ROLE_LABELS[e.user.role]}
                        </span>
                      ) : null}
                      <span className="mx-2 text-ink-tertiary">·</span>
                      <Describe entry={e} base={base} />
                    </p>
                    <Values entry={e} />
                  </div>
                </li>
              ))}
            </ol>
            {log.hasNextPage ? (
              <div className="flex justify-center border-t border-line py-3">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={log.isFetchingNextPage}
                  onClick={() => void log.fetchNextPage()}
                >
                  Load older entries
                </Button>
              </div>
            ) : null}
          </>
        )}
      </Card>
    </>
  );
}
