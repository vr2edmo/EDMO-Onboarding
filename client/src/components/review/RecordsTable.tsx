import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  columnSizingFeature,
  createColumnHelper,
  tableFeatures,
  useTable,
  type Row as TableRowModel,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, ExternalLink } from 'lucide-react';
import { Link } from 'react-router';
import {
  BUCKET_SUMMARY_FIELDS,
  CONFIDENCE_LABELS,
  FIELD_LABELS,
  REVIEW_STATUS_LABELS,
  type Bucket,
  type RecordSummary,
} from '@tce/shared';
import { Badge } from '../ui/Badge.tsx';
import { Input } from '../ui/Input.tsx';
import { EmptyState } from '../ui/States.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { confidenceTone, reviewStatusTone } from './tones.ts';
import { draftFor, kindOf, parseDraft } from './fieldKinds.ts';
import type { Sort } from './sortRows.ts';
import { displayValue } from '../../lib/format.ts';
import { cn } from '../../lib/cn.ts';

const features = tableFeatures({ columnSizingFeature });
const helper = createColumnHelper<typeof features, RecordSummary>();
const EMPTY: RecordSummary[] = [];
const WIDE_FIELDS = new Set([
  'title',
  'prerequisites',
  'summary',
  'name',
  'examName',
  'sendingInstitution',
  'equivalentCourses',
  'receivingCourseCodes',
]);
const INLINE_KINDS = new Set(['text', 'number', 'url']);
/** Columns that grow to fill spare width, with the least each needs; the rest are fixed. */
const FLEX_MIN: Record<string, number> = {
  title: 240,
  prerequisites: 160,
  summary: 240,
  name: 240,
  examName: 200,
};
const isFlex = (id: string) => id in FLEX_MIN;
const ROW_PADDING = 24; // px-3 on both sides
const FALLBACK_WIDTH = 1200;
const ROW_HEIGHT = 40;
const HEADER_HEIGHT = 36;

interface InlineEdit {
  id: string;
  field: string;
  draft: string;
}

/** Row callbacks behind a stable object, so memoized rows only re-render when their data does. */
interface RowActions {
  select: (id: string) => void;
  check: (id: string, on: boolean) => void;
  startInline: (edit: InlineEdit) => void;
  setInlineDraft: (draft: string) => void;
  inlineKey: (e: KeyboardEvent<HTMLInputElement>) => void;
  cancelInline: () => void;
}

/**
 * One virtualized table per bucket. TanStack Table owns the column model; TanStack Virtual
 * renders only the visible rows, each a memoized component, so 5,000 records scroll smoothly.
 * Rows arrive sorted (see sortRows.ts) so the page can walk the same order with J and K.
 */
export function RecordsTable({
  institutionId,
  bucket,
  rows,
  loading,
  selectedId,
  onSelect,
  sort,
  onSortChange,
  checked,
  onCheck,
  onCheckAll,
  onInlineEdit,
}: {
  institutionId: string;
  bucket: Bucket;
  rows: RecordSummary[] | undefined;
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  sort: Sort;
  onSortChange: (sort: Sort) => void;
  checked: ReadonlySet<string>;
  onCheck: (id: string, on: boolean) => void;
  onCheckAll: (on: boolean) => void;
  onInlineEdit: (id: string, field: string, value: unknown) => Promise<void>;
}) {
  const summaryFields = BUCKET_SUMMARY_FIELDS[bucket].filter(
    (f) => f !== 'courseCode' && f !== 'name',
  );

  const columns = useMemo(
    () =>
      helper.columns([
        helper.display({ id: 'select', header: '', size: 36 }),
        helper.accessor('key', { id: 'key', header: 'Key', size: 140 }),
        ...summaryFields.map((field) =>
          helper.accessor((r) => r.values[field], {
            id: field,
            header: FIELD_LABELS[field] ?? field,
            size: WIDE_FIELDS.has(field) ? 260 : 110,
          }),
        ),
        helper.accessor('confidence', { id: 'confidence', header: 'Confidence', size: 170 }),
        helper.accessor('reviewStatus', { id: 'reviewStatus', header: 'Status', size: 110 }),
        helper.accessor('page', { id: 'page', header: 'Source', size: 90 }),
      ]),
    // summaryFields derives from bucket alone
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bucket],
  );

  const data = rows ?? EMPTY;
  const table = useTable({ features, columns, data });
  const tableRows = table.getRowModel().rows;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollWidth, setScrollWidth] = useState(0);
  const hasGrid = loading || data.length > 0;
  // Follow the scroll container's width so the flexible columns fill it exactly.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setScrollWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasGrid]);
  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => tableRows[index]!.id,
    overscan: 8,
    scrollMargin: HEADER_HEIGHT, // the sticky header sits above the rows inside the scroller
  });
  const [inline, setInline] = useState<InlineEdit | null>(null);
  const [inlineSaving, setInlineSaving] = useState(false);

  // Keep the selected row in view when J/K (or a link) changes the selection.
  useEffect(() => {
    if (!selectedId) return;
    const index = data.findIndex((r) => r.id === selectedId);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
    // Only the selection should trigger this; data changes keep the user's scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // The latest callbacks, read through refs so the row actions object never changes.
  const latest = useRef({ onSelect, onCheck, onInlineEdit, inline, inlineSaving });
  useEffect(() => {
    latest.current = { onSelect, onCheck, onInlineEdit, inline, inlineSaving };
  });
  const actions = useMemo<RowActions>(() => {
    const commit = async () => {
      const { inline: edit, onInlineEdit: save, inlineSaving: saving } = latest.current;
      if (!edit || saving) return;
      setInlineSaving(true);
      try {
        await save(edit.id, edit.field, parseDraft(kindOf(edit.field, null), edit.draft));
        setInline(null);
      } catch {
        // the page shows the error; the editor stays open with the draft
      } finally {
        setInlineSaving(false);
      }
    };
    return {
      select: (id) => latest.current.onSelect(id),
      check: (id, on) => latest.current.onCheck(id, on),
      startInline: (edit) => setInline(edit),
      setInlineDraft: (draft) => setInline((prev) => (prev ? { ...prev, draft } : prev)),
      inlineKey: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          void commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setInline(null);
        }
      },
      cancelInline: () => {
        if (!latest.current.inlineSaving) setInline(null);
      },
    };
  }, []);

  // Every row is its own grid, so the columns must be fixed pixels shared by all rows: a
  // flexible track would size itself to each row's content and the columns would drift.
  const leafColumns = table.getAllLeafColumns();
  const fixedTotal = leafColumns.reduce((sum, c) => sum + (isFlex(c.id) ? 0 : c.getSize()), 0);
  const flexMinTotal = leafColumns.reduce((sum, c) => sum + (FLEX_MIN[c.id] ?? 0), 0);
  const spare = Math.max(
    0,
    (scrollWidth || FALLBACK_WIDTH) - ROW_PADDING - fixedTotal - flexMinTotal,
  );
  // Spare width goes to the flexible columns in proportion to their minimums.
  const widthOf = (id: string, size: number) =>
    isFlex(id)
      ? Math.floor(FLEX_MIN[id]! + (flexMinTotal ? (spare * FLEX_MIN[id]!) / flexMinTotal : 0))
      : size;
  const widths = leafColumns.map((c) => widthOf(c.id, c.getSize()));
  const gridTemplate = widths.map((w) => `${w}px`).join(' ');
  const rowWidth = widths.reduce((a, b) => a + b, 0) + ROW_PADDING;

  const allChecked = data.length > 0 && data.every((r) => checked.has(r.id));
  const someChecked = !allChecked && data.some((r) => checked.has(r.id));

  if (!loading && data.length === 0) {
    return (
      <EmptyState
        title="No records yet"
        description="Start extraction on a source and records stream in here as each chunk finishes, or add one by hand."
        className="py-16"
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto" role="grid" aria-busy={loading}>
        <div
          role="row"
          className="sticky top-0 z-10 grid h-9 items-center border-b border-line bg-page px-3 type-caption text-ink-secondary"
          style={{ gridTemplateColumns: gridTemplate, width: rowWidth }}
        >
          {table.getAllLeafColumns().map((col) => {
            if (col.id === 'select') {
              return (
                <span key={col.id} className="flex h-9 items-center">
                  <input
                    type="checkbox"
                    aria-label="Select all rows"
                    checked={allChecked}
                    ref={(el) => {
                      if (el) el.indeterminate = someChecked;
                    }}
                    onChange={(e) => onCheckAll(e.target.checked)}
                    className="size-4 accent-[var(--color-brand)]"
                  />
                </span>
              );
            }
            const active = sort.id === col.id;
            return (
              <button
                key={col.id}
                type="button"
                role="columnheader"
                aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                onClick={() => onSortChange({ id: col.id, desc: active ? !sort.desc : false })}
                className="flex h-9 items-center gap-1 truncate pr-3 text-left hover:text-ink"
              >
                {typeof col.columnDef.header === 'string' ? col.columnDef.header : col.id}
                {active ? (
                  sort.desc ? (
                    <ArrowDown className="size-3" aria-hidden />
                  ) : (
                    <ArrowUp className="size-3" aria-hidden />
                  )
                ) : null}
              </button>
            );
          })}
        </div>
        {loading && tableRows.length === 0 ? (
          <div className="p-6">
            <Spinner label="Loading records" />
          </div>
        ) : null}
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = tableRows[item.index]!;
            const r = row.original;
            return (
              <Row
                key={row.id}
                row={row}
                top={item.start - HEADER_HEIGHT}
                gridTemplate={gridTemplate}
                rowWidth={rowWidth}
                institutionId={institutionId}
                bucket={bucket}
                selected={r.id === selectedId}
                isChecked={checked.has(r.id)}
                inline={inline && inline.id === r.id ? inline : null}
                inlineSaving={inlineSaving}
                actions={actions}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface RowProps {
  row: TableRowModel<typeof features, RecordSummary>;
  top: number;
  gridTemplate: string;
  rowWidth: number;
  institutionId: string;
  bucket: Bucket;
  selected: boolean;
  isChecked: boolean;
  inline: InlineEdit | null;
  inlineSaving: boolean;
  actions: RowActions;
}

/** One table row. Memoized: a scroll or a selection change re-renders only the rows that changed. */
const Row = memo(function Row({
  row,
  top,
  gridTemplate,
  rowWidth,
  institutionId,
  bucket,
  selected,
  isChecked,
  inline,
  inlineSaving,
  actions,
}: RowProps) {
  const r = row.original;
  return (
    <div
      role="row"
      aria-selected={selected}
      onClick={(e) => {
        if (e.detail <= 1) actions.select(r.id); // a double-click edits; it must not toggle the row off
      }}
      className={cn(
        'absolute left-0 grid cursor-pointer items-center border-b border-line-subtle px-3 type-body-sm',
        selected ? 'bg-brand-soft' : isChecked ? 'bg-subtle' : 'hover:bg-ghost-hover',
      )}
      style={{
        transform: `translateY(${top}px)`,
        height: ROW_HEIGHT,
        width: rowWidth,
        gridTemplateColumns: gridTemplate,
      }}
    >
      {row.getAllCells().map((cell) => {
        const id = cell.column.id;
        if (id === 'select') {
          return (
            <span key={cell.id} className="flex items-center">
              <input
                type="checkbox"
                aria-label={`Select ${r.key}`}
                checked={isChecked}
                onChange={(e) => actions.check(r.id, e.target.checked)}
                onClick={(e) => e.stopPropagation()}
                className="size-4 accent-[var(--color-brand)]"
              />
            </span>
          );
        }
        if (id === 'key') {
          return (
            <span key={cell.id} className="flex min-w-0 items-center gap-1.5 pr-3">
              <span className="truncate font-medium text-ink" title={r.key}>
                {r.key}
              </span>
              {r.origin === 'manual' ? <Badge tone="brand">Manual</Badge> : null}
              {r.origin === 'imported' ? <Badge tone="info">Imported</Badge> : null}
            </span>
          );
        }
        if (id === 'confidence') {
          return (
            <span key={cell.id} className="flex items-center gap-1 pr-3">
              <Badge tone={confidenceTone[r.confidence]}>{CONFIDENCE_LABELS[r.confidence]}</Badge>
              {r.hasConflict ? <Badge tone="error">Conflict</Badge> : null}
              {r.sourceNotFound ? <Badge tone="warning">Not found</Badge> : null}
            </span>
          );
        }
        if (id === 'reviewStatus') {
          return (
            <span key={cell.id} className="truncate pr-3">
              <Badge tone={reviewStatusTone[r.reviewStatus]} dot>
                {REVIEW_STATUS_LABELS[r.reviewStatus]}
              </Badge>
            </span>
          );
        }
        if (id === 'page') {
          return r.sourceId && r.page ? (
            <Link
              key={cell.id}
              to={`/w/${institutionId}/sources/${r.sourceId}?page=${r.page}&highlight=${r.id}:${BUCKET_SUMMARY_FIELDS[bucket][0] ?? 'name'}`}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 text-ink-brand hover:underline"
            >
              p. {r.page} <ExternalLink className="size-3" aria-hidden />
            </Link>
          ) : (
            <span key={cell.id} className="text-ink-tertiary">
              —
            </span>
          );
        }
        if (inline && inline.field === id) {
          return (
            <span key={cell.id} className="pr-3" onClick={(e) => e.stopPropagation()}>
              <Input
                autoFocus
                aria-label={`Edit ${FIELD_LABELS[id] ?? id}`}
                value={inline.draft}
                disabled={inlineSaving}
                onChange={(e) => actions.setInlineDraft(e.target.value)}
                onKeyDown={actions.inlineKey}
                onBlur={actions.cancelInline}
                className="h-7 px-2"
              />
            </span>
          );
        }
        const value = cell.getValue();
        const text = displayValue(id, value);
        const kind = kindOf(id, value);
        const editable = INLINE_KINDS.has(kind);
        return (
          <span
            key={cell.id}
            className="truncate pr-3 text-ink-secondary"
            title={editable ? `${text}\nDouble-click to edit` : text}
            onDoubleClick={(e) => {
              if (!editable) return;
              e.stopPropagation();
              actions.startInline({ id: r.id, field: id, draft: draftFor(kind, value) });
            }}
          >
            {text}
          </span>
        );
      })}
    </div>
  );
});
