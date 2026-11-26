import { useRef, type KeyboardEvent } from 'react';
import { BUCKETS, BUCKET_LABELS, type Bucket, type RecordCounts } from '@tce/shared';
import { cn } from '../../lib/cn.ts';

/**
 * The five buckets as a tab strip above the filters: name, record count, and the verified and
 * conflict figures underneath. Once the card is narrower than 768 px the figures move to the
 * tooltip and the tabs tighten, wrapping to a second row if they still do not fit beside a
 * wide editor. Arrow keys walk the tabs and select as they go.
 */
export function BucketTabs({
  counts,
  active,
  onSelect,
}: {
  counts: RecordCounts | undefined;
  active: Bucket;
  onSelect: (bucket: Bucket) => void;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = BUCKETS.length - 1;
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (e.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    if (next === null) return;
    e.preventDefault();
    tabs.current[next]?.focus();
    onSelect(BUCKETS[next]!);
  };

  return (
    <div
      role="tablist"
      aria-label="Buckets"
      className="flex shrink-0 flex-wrap items-stretch gap-x-1 border-b border-line px-3"
    >
      {BUCKETS.map((bucket, i) => {
        const c = counts?.[bucket];
        const total = c?.total ?? 0;
        const verified = c?.verified ?? 0;
        const conflicts = c?.conflicts ?? 0;
        const isActive = bucket === active;
        const detail =
          total === 0 ? 'Nothing extracted yet' : `${verified} verified · ${conflicts} conflicts`;
        return (
          <button
            key={bucket}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`bucket-tab-${bucket}`}
            aria-selected={isActive}
            aria-controls="bucket-panel"
            tabIndex={isActive ? 0 : -1}
            title={`${BUCKET_LABELS[bucket]}: ${detail}`}
            onClick={() => onSelect(bucket)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'flex shrink-0 flex-col items-start rounded-t-md border-b-2 px-3 pb-2 pt-2.5 text-left transition-colors @max-3xl:px-2',
              isActive ? 'border-brand' : 'border-transparent hover:border-line-strong',
            )}
          >
            <span className="flex items-center gap-2 whitespace-nowrap">
              <span
                className={cn(
                  'type-body-md @max-3xl:type-body-sm',
                  isActive ? 'font-semibold text-ink' : 'font-medium text-ink-secondary',
                )}
              >
                {BUCKET_LABELS[bucket]}
              </span>
              <span className="rounded-full bg-subtle px-1.5 type-body-sm tabular-nums text-ink-tertiary">
                {total}
              </span>
            </span>
            <span className="hidden whitespace-nowrap type-caption text-ink-tertiary @3xl:block">
              {detail}
            </span>
          </button>
        );
      })}
    </div>
  );
}
