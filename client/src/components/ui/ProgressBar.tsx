import { cn } from '../../lib/cn.ts';

export type ProgressTone = 'brand' | 'success' | 'warning' | 'error';

const fills: Record<ProgressTone, string> = {
  brand: 'bg-primary',
  success: 'bg-success-solid',
  warning: 'bg-warning-solid',
  error: 'bg-error-solid',
};

export interface ProgressBarProps {
  /** 0..1 */
  value: number;
  tone?: ProgressTone;
  /** Shown only to assistive tech. */
  label: string;
  /** Indeterminate animation while nothing is known yet. */
  busy?: boolean;
  className?: string;
}

export function ProgressBar({ value, tone = 'brand', label, busy, className }: ProgressBarProps) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={busy ? undefined : pct}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-subtle', className)}
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-300',
          fills[tone],
          busy && 'w-1/3 animate-pulse',
        )}
        style={busy ? undefined : { width: `${pct}%` }}
      />
    </div>
  );
}
