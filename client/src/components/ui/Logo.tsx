import { cn } from '../../lib/cn.ts';

/**
 * Logo slot. Replace the mark and wordmark here once EDMO supplies the logo asset;
 * nothing else in the app references the logo.
 */
export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand font-display text-body-lg font-bold text-ink-on-brand"
        aria-hidden
      >
        E
      </span>
      {!compact ? (
        <span className="flex flex-col leading-none">
          <span className="font-display text-body-lg font-bold tracking-tight text-ink">EDMO</span>
          <span className="type-caption text-ink-tertiary">Admin Console</span>
        </span>
      ) : null}
    </div>
  );
}
