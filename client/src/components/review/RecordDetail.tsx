import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Check, CheckCheck, FileText, Maximize2, Minimize2, Pencil, Trash2, X } from 'lucide-react';
import {
  BUCKET_FIELDS,
  CONFIDENCE_LABELS,
  COURSE_CODE_FIELDS,
  ENUM_LABELS,
  FIELD_FLAG_LABELS,
  FIELD_LABELS,
  REVIEW_STATUS_LABELS,
  type Bucket,
  type FieldState,
  type RecordDto,
  type ResolveConflictInput,
} from '@tce/shared';
import {
  useDeleteRecord,
  useEditField,
  useRecord,
  useRecordKeys,
  useResolveConflict,
  useVerifyField,
  useVerifyRecord,
} from '../../api/records.ts';
import { useSources } from '../../api/sources.ts';
import { errorMessage } from '../../api/client.ts';
import { CourseCodeChips } from './CourseCodeChips.tsx';
import { FieldEditor, type RequirementGroupValue } from './FieldEditor.tsx';
import { isCompactField } from './fieldKinds.ts';
import { HistoryList } from './HistoryList.tsx';
import { SourcePane } from './SourcePane.tsx';
import { confidenceTone, fieldStatusTone, reviewStatusTone } from './tones.ts';
import { Badge } from '../ui/Badge.tsx';
import { Button } from '../ui/Button.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { ErrorState } from '../ui/States.tsx';
import { displayValue, formatValue } from '../../lib/format.ts';
import { cn } from '../../lib/cn.ts';
import { isTyping } from '../../lib/keyboard.ts';
import { readStored, writeStored } from '../../lib/storage.ts';

type Tab = 'fields' | 'source' | 'history';

/** The panel's width is the user's: dragged, remembered, never narrower than the fields need. */
const DETAIL_WIDTH_KEY = 'tce.review.detailWidth';
const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 420;
const KEY_STEP = 16;
const halfViewport = () => Math.max(MIN_WIDTH, Math.floor(window.innerWidth / 2));
const clampWidth = (w: number, max: number) =>
  Math.min(Math.max(Math.round(w), MIN_WIDTH), Math.max(max, MIN_WIDTH));
const storedWidth = () => {
  const n = Number(readStored(DETAIL_WIDTH_KEY));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_WIDTH;
};

/**
 * The right-hand pane: every field with its value, confidence, checks and conflicts, each
 * editable and verifiable; the source page beside them; the record's history.
 */
export function RecordDetail({
  institutionId,
  bucket,
  recordId,
  enabled,
  expanded,
  onToggleExpand,
  onClose,
  onDeleted,
}: {
  institutionId: string;
  bucket: Bucket;
  recordId: string;
  /** False while a dialog is open, so the pane's shortcuts stay quiet. */
  enabled: boolean;
  /** True while the pane has the table's space. */
  expanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
  onDeleted: (record: RecordDto) => void;
}) {
  const record = useRecord(institutionId, recordId);

  // Width: between 420 px and half the window, dragged by the left edge or nudged with the
  // arrow keys on it, kept in this browser. Expanded, the pane fills what the table had.
  const [max, setMax] = useState(halfViewport);
  const [width, setWidth] = useState(() => clampWidth(storedWidth(), halfViewport()));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; width: number } | null>(null);
  useEffect(() => {
    const onResize = () => {
      const m = halfViewport();
      setMax(m);
      setWidth((w) => clampWidth(w, m));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const commit = (w: number) => {
    setWidth(w);
    writeStored(DETAIL_WIDTH_KEY, String(w));
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width };
    setDragging(true);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setWidth(clampWidth(drag.current.width + (drag.current.x - e.clientX), max));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const w = clampWidth(drag.current.width + (drag.current.x - e.clientX), max);
    drag.current = null;
    setDragging(false);
    commit(w);
  };
  const onHandleKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const next =
      e.key === 'ArrowLeft'
        ? width + KEY_STEP
        : e.key === 'ArrowRight'
          ? width - KEY_STEP
          : e.key === 'Home'
            ? MIN_WIDTH
            : e.key === 'End'
              ? max
              : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    commit(clampWidth(next, max));
  };

  return (
    <aside
      className={cn(
        'relative flex h-full min-h-0 shrink-0 flex-col rounded-lg border border-line bg-surface shadow-card',
        expanded && 'min-w-0 flex-1',
      )}
      style={expanded ? undefined : { width }}
    >
      {!expanded ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the record panel"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={max}
          aria-valuenow={width}
          tabIndex={0}
          title="Drag to resize"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onHandleKey}
          className="group absolute inset-y-0 -left-2 z-10 w-4 cursor-col-resize touch-none rounded-md"
        >
          <div
            className={cn(
              'mx-auto h-full w-0.5 rounded-full transition-colors',
              dragging ? 'bg-brand' : 'bg-transparent group-hover:bg-line-strong',
            )}
          />
        </div>
      ) : null}
      {dragging ? (
        <div className="fixed inset-0 z-50 cursor-col-resize select-none" aria-hidden />
      ) : null}
      {record.isPending ? (
        <div className="p-6">
          <Spinner label="Loading record" />
        </div>
      ) : record.isError ? (
        <ErrorState error={record.error} className="py-8" />
      ) : (
        <DetailBody
          key={recordId}
          institutionId={institutionId}
          bucket={bucket}
          record={record.data}
          enabled={enabled}
          expanded={expanded}
          onToggleExpand={onToggleExpand}
          onClose={onClose}
          onDeleted={onDeleted}
        />
      )}
    </aside>
  );
}

function DetailBody({
  institutionId,
  bucket,
  record,
  enabled,
  expanded,
  onToggleExpand,
  onClose,
  onDeleted,
}: {
  institutionId: string;
  bucket: Bucket;
  record: RecordDto;
  enabled: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
  onDeleted: (record: RecordDto) => void;
}) {
  const recordId = record.id;
  const courseKeys = useRecordKeys(institutionId, 'course');
  const sources = useSources(institutionId);
  const sourceNames = useMemo(
    () => new Map((sources.data ?? []).map((s) => [s.id, s.filename ?? s.seedUrl ?? 'source'])),
    [sources.data],
  );
  const order = useMemo(() => {
    const base = BUCKET_FIELDS[bucket];
    const extra = Object.keys(record.fields).filter((f) => !base.includes(f));
    return [...base, ...extra].filter((f) => record.fields[f]);
  }, [bucket, record.fields]);

  const [tab, setTab] = useState<Tab>('fields');
  const [focused, setFocused] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [sourceField, setSourceField] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());

  const editField = useEditField(institutionId);
  const verifyField = useVerifyField(institutionId);
  const resolve = useResolveConflict(institutionId);
  const verifyRecord = useVerifyRecord(institutionId);
  const remove = useDeleteRecord(institutionId);

  const save = async (name: string, value: unknown) => {
    setEditError(null);
    try {
      await editField.mutateAsync({ recordId, field: name, value });
      setEditing(null);
    } catch (err) {
      setEditError(errorMessage(err));
    }
  };
  const startEdit = (name: string) => {
    setTab('fields');
    setFocused(name);
    setEditing(name);
    setEditError(null);
  };
  const openSource = (name: string) => {
    setFocused(name);
    setSourceField(name);
    setTab('source');
  };
  const verifyFieldMutate = verifyField.mutate;
  const fieldStatus = focused ? record.fields[focused]?.status : undefined;

  // Field shortcuts run in the capture phase so an open editor can swallow Escape before the
  // page closes the pane.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (editing) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setEditing(null);
          setEditError(null);
        }
        return;
      }
      if (isTyping(e.target)) return;
      const idx = focused ? order.indexOf(focused) : -1;
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setTab('fields');
          setFocused(order[Math.min(idx + 1, order.length - 1)] ?? null);
          break;
        case 'ArrowUp':
          e.preventDefault();
          setTab('fields');
          setFocused(order[Math.max(idx - 1, 0)] ?? null);
          break;
        case 'e':
        case 'E': {
          const name = focused ?? order[0];
          if (name) {
            e.preventDefault();
            setTab('fields');
            setFocused(name);
            setEditing(name);
            setEditError(null);
          }
          break;
        }
        case 'f':
        case 'F':
          if (focused && fieldStatus !== 'verified') {
            e.preventDefault();
            verifyFieldMutate({ recordId, field: focused });
          }
          break;
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [enabled, editing, focused, order, recordId, fieldStatus, verifyFieldMutate]);

  useEffect(() => {
    if (!focused) return;
    rowRefs.current.get(focused)?.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  const verified = record.reviewStatus === 'verified';
  const title = record.fields.title?.value ?? record.fields.name?.value;

  return (
    <>
      <header className="flex items-start gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 type-overline text-ink-tertiary">
            <Badge tone={reviewStatusTone[record.reviewStatus]} dot>
              {REVIEW_STATUS_LABELS[record.reviewStatus]}
            </Badge>
            {record.origin === 'manual' ? <Badge tone="brand">Added by hand</Badge> : null}
            {record.origin === 'imported' ? (
              <Badge tone="info">Imported by a connector</Badge>
            ) : null}
          </p>
          <h2 className="mt-1 truncate type-h4 text-ink" title={record.key}>
            {record.key}
          </h2>
          <p className="truncate type-body-sm text-ink-secondary">{formatValue(title)}</p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          icon={expanded ? <Minimize2 /> : <Maximize2 />}
          aria-label={expanded ? 'Show the table' : 'Expand the editor'}
          title={expanded ? 'Show the table (Esc)' : 'Expand the editor over the table'}
          aria-pressed={expanded}
          onClick={onToggleExpand}
          className="px-2"
        />
        <Button
          variant="ghost"
          size="sm"
          icon={<X />}
          aria-label="Close"
          onClick={onClose}
          className="px-2"
        />
      </header>

      <div className="flex items-center gap-2 border-b border-line px-5 py-2">
        <Button
          size="sm"
          variant={verified ? 'secondary' : 'primary'}
          icon={<CheckCheck />}
          disabled={verified}
          loading={verifyRecord.isPending}
          onClick={() => verifyRecord.mutate(recordId)}
          title="Verify every field (V)"
        >
          {verified ? 'Verified' : 'Verify record'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 />}
          loading={remove.isPending}
          onClick={() => void remove.mutateAsync(recordId).then(onDeleted)}
          title="Delete this record (you can undo)"
        >
          Delete
        </Button>
        <div role="tablist" className="ml-auto flex gap-1">
          {(
            [
              ['fields', 'Fields'],
              ['source', 'Source'],
              ['history', 'History'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'rounded-md px-2.5 py-1 type-body-sm font-medium transition-colors',
                tab === id
                  ? 'bg-brand-soft text-ink-brand'
                  : 'text-ink-secondary hover:bg-ghost-hover',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'fields' ? (
        // A container query, not the window: two columns once the pane itself is 448 px wide.
        <div className="@container min-h-0 flex-1 overflow-auto">
          <dl className="grid grid-cols-1 @md:grid-cols-2">
            {order.map((name) => (
              <FieldRow
                key={name}
                ref={(el) => {
                  if (el) rowRefs.current.set(name, el);
                  else rowRefs.current.delete(name);
                }}
                name={name}
                field={record.fields[name]!}
                compact={isCompactField(name, record.fields[name]!.value)}
                institutionId={institutionId}
                courseKeys={courseKeys.data}
                sourceNames={sourceNames}
                focused={focused === name}
                editing={editing === name}
                editError={editing === name ? editError : null}
                saving={editField.isPending && editing === name}
                resolving={resolve.isPending}
                onFocus={() => setFocused(name)}
                onEdit={() => startEdit(name)}
                onCancel={() => {
                  setEditing(null);
                  setEditError(null);
                }}
                onSave={(value) => void save(name, value)}
                onVerify={() => verifyField.mutate({ recordId, field: name })}
                onResolve={(choice) => resolve.mutate({ recordId, field: name, choice })}
                onOpenSource={() => openSource(name)}
              />
            ))}
          </dl>
        </div>
      ) : tab === 'source' ? (
        <SourcePane institutionId={institutionId} record={record} field={sourceField ?? focused} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <HistoryList institutionId={institutionId} recordId={recordId} />
        </div>
      )}

      <footer className="border-t border-line px-5 py-2 type-caption text-ink-tertiary">
        ↑ ↓ field · E edit · F verify field · V verify record · J K next record · ? help
      </footer>
    </>
  );
}

interface FieldRowProps {
  ref: (el: HTMLDivElement | null) => void;
  name: string;
  field: FieldState;
  institutionId: string;
  courseKeys: Record<string, string> | undefined;
  sourceNames: Map<string, string>;
  /** Shares a row with the next compact field when the pane is wide enough. */
  compact: boolean;
  focused: boolean;
  editing: boolean;
  editError: string | null;
  saving: boolean;
  resolving: boolean;
  onFocus: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (value: unknown) => void;
  onVerify: () => void;
  onResolve: (choice: ResolveConflictInput) => void;
  onOpenSource: () => void;
}

function FieldRow({
  ref,
  name,
  field,
  institutionId,
  courseKeys,
  sourceNames,
  compact,
  focused,
  editing,
  editError,
  saving,
  resolving,
  onFocus,
  onEdit,
  onCancel,
  onSave,
  onVerify,
  onResolve,
  onOpenSource,
}: FieldRowProps) {
  const prov = field.provenance[0];
  const isLong = typeof field.value === 'string' && field.value.length > 120;
  const isCodes = COURSE_CODE_FIELDS.has(name) && Array.isArray(field.value);
  const isGroups = name === 'requirementGroups' && Array.isArray(field.value);
  const verified = field.status === 'verified';
  // Source, edit and verify. A full-width row keeps them on the label line; a compact cell has
  // no room there, so they sit at the end of the value instead.
  const actions = (
    <span
      className={cn(
        '-my-0.5 flex shrink-0 items-center gap-0.5 transition-opacity',
        focused ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
      )}
    >
      {prov?.page ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenSource();
          }}
          className="inline-flex h-6 items-center gap-1 rounded-xs px-1.5 type-body-sm text-ink-brand hover:bg-brand-soft"
          title={`${sourceNames.get(prov.sourceId) ?? 'Source'}: ${prov.quote}`}
        >
          <FileText className="size-3.5" aria-hidden />
          {prov.url ? 'web' : 'p.'} {prov.page}
        </button>
      ) : null}
      <IconButton label={`Edit ${FIELD_LABELS[name] ?? name}`} onClick={onEdit}>
        <Pencil className="size-3.5" aria-hidden />
      </IconButton>
      {!verified ? (
        <IconButton label={`Verify ${FIELD_LABELS[name] ?? name}`} onClick={onVerify}>
          <Check className="size-3.5" aria-hidden />
        </IconButton>
      ) : null}
    </span>
  );
  return (
    <div
      ref={ref}
      data-field-row={name}
      onClick={onFocus}
      onDoubleClick={(e) => {
        if (!editing && !isTyping(e.target)) onEdit();
      }}
      className={cn(
        'group min-w-0 border-b border-line-subtle px-5 py-3 transition-colors',
        !compact && '@md:col-span-2',
        focused ? 'bg-brand-soft/40 ring-1 ring-inset ring-line-focus' : 'hover:bg-ghost-hover/60',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <dt className="type-caption text-ink-secondary">{FIELD_LABELS[name] ?? name}</dt>
          <Badge tone={confidenceTone[field.confidence]}>
            {CONFIDENCE_LABELS[field.confidence]}
          </Badge>
          {field.status !== 'extracted' ? (
            <Badge
              tone={fieldStatusTone[field.status]}
              title={
                field.status === 'edited'
                  ? `AI value: ${formatValue(field.extractedValue)}`
                  : undefined
              }
              className={field.status === 'edited' ? 'cursor-help' : undefined}
            >
              {field.status === 'edited' ? 'Edited' : 'Verified'}
            </Badge>
          ) : null}
          {field.flags.map((flag) => (
            <Badge key={flag} tone={flag === 'credits_derived' ? 'info' : 'warning'}>
              {FIELD_FLAG_LABELS[flag]}
            </Badge>
          ))}
          {field.conflicts.length > 0 ? <Badge tone="error">Conflict</Badge> : null}
        </div>
        {!compact ? actions : null}
      </div>
      <dd
        className={cn(
          'mt-1 flex items-start justify-between gap-2 type-body-md text-ink',
          isLong && !editing ? 'whitespace-pre-wrap' : '',
        )}
      >
        <div className="min-w-0 flex-1">
          {editing ? (
            <FieldEditor
              name={name}
              value={field.value}
              saving={saving}
              error={editError}
              onSave={onSave}
              onCancel={onCancel}
            />
          ) : isGroups ? (
            <RequirementGroups
              groups={field.value as RequirementGroupValue[]}
              courseKeys={courseKeys}
              institutionId={institutionId}
            />
          ) : isCodes ? (
            <CourseCodeChips
              codes={field.value as string[]}
              courseKeys={courseKeys}
              institutionId={institutionId}
            />
          ) : (
            displayValue(name, field.value)
          )}
        </div>
        {compact && !editing ? actions : null}
      </dd>
      {field.conflicts.length > 0 && !editing ? (
        <ConflictChoices
          field={field}
          name={name}
          sourceNames={sourceNames}
          resolving={resolving}
          onResolve={onResolve}
          onEdit={onEdit}
        />
      ) : null}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="inline-flex size-6 items-center justify-center rounded-xs text-ink-secondary hover:bg-ghost-hover hover:text-ink"
    >
      {children}
    </button>
  );
}

/** Every candidate value with its source; the admin keeps one or types their own. */
function ConflictChoices({
  field,
  name,
  sourceNames,
  resolving,
  onResolve,
  onEdit,
}: {
  field: FieldState;
  name: string;
  sourceNames: Map<string, string>;
  resolving: boolean;
  onResolve: (choice: ResolveConflictInput) => void;
  onEdit: () => void;
}) {
  const current = field.provenance[0];
  const where = (page: number | null, url: string | null) =>
    page ? ` (${url ? 'page' : 'p.'} ${page})` : '';
  return (
    <div className="mt-2 rounded-md border border-error-line bg-error-soft/40 p-2">
      <p className="type-caption text-error">Sources disagree. Keep one value:</p>
      <ul className="mt-1 flex flex-col gap-1">
        {current ? (
          <li className="flex items-center gap-2 type-body-sm">
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-ink">{displayValue(name, field.value)}</span>
              <span className="text-ink-secondary">
                {' · '}
                {sourceNames.get(current.sourceId) ?? 'this source'}
                {where(current.page, current.url)}
              </span>
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={resolving}
              onClick={() => onResolve({ sourceId: current.sourceId })}
            >
              Keep
            </Button>
          </li>
        ) : null}
        {field.conflicts.map((c, i) => (
          <li key={i} className="flex items-center gap-2 type-body-sm">
            <span className="min-w-0 flex-1 truncate" title={c.quote}>
              <span className="font-medium text-ink">{displayValue(name, c.value)}</span>
              <span className="text-ink-secondary">
                {' · '}
                {sourceNames.get(c.sourceId) ?? 'another source'}
                {where(c.page, null)}
              </span>
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={resolving}
              onClick={() => onResolve({ sourceId: c.sourceId })}
            >
              Use
            </Button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onEdit}
        className="mt-1 type-body-sm text-ink-brand hover:underline"
      >
        Type a different value
      </button>
    </div>
  );
}

/** Requirement groups as cards: heading, rule, course chips, grade and notes. */
function RequirementGroups({
  groups,
  courseKeys,
  institutionId,
}: {
  groups: RequirementGroupValue[];
  courseKeys: Record<string, string> | undefined;
  institutionId: string;
}) {
  if (groups.length === 0) return <span className="text-ink-tertiary">—</span>;
  const typeLabels = ENUM_LABELS.type ?? {};
  return (
    <ol className="flex flex-col gap-2">
      {groups.map((g, i) => (
        <li key={i} className="rounded-md border border-line bg-page p-3">
          <p className="type-body-md font-medium text-ink">{g.name ?? `Group ${i + 1}`}</p>
          <p className="mt-0.5 type-body-sm text-ink-secondary">
            {typeLabels[g.type] ?? g.type}
            {g.n !== null ? ` · ${g.n}` : ''}
            {g.minGrade ? ` · minimum grade ${g.minGrade}` : ''}
          </p>
          <div className="mt-2">
            <CourseCodeChips
              codes={g.courses}
              courseKeys={courseKeys}
              institutionId={institutionId}
            />
          </div>
          {g.notes ? <p className="mt-2 type-body-sm text-ink-tertiary">{g.notes}</p> : null}
        </li>
      ))}
    </ol>
  );
}
