import type { ReactNode } from 'react';
import { CircleAlert, Inbox } from 'lucide-react';
import { Button } from './Button.tsx';
import { errorMessage } from '../../api/client.ts';
import { cn } from '../../lib/cn.ts';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

/** The empty state every list and panel shows before it has data. */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}
    >
      <div className="mb-4 flex size-12 items-center justify-center rounded-lg bg-subtle text-ink-tertiary [&>svg]:size-6">
        {icon ?? <Inbox aria-hidden />}
      </div>
      <h3 className="type-h5 text-ink">{title}</h3>
      {description ? (
        <p className="mt-1 max-w-md type-body-md text-ink-secondary">{description}</p>
      ) : null}
      {action ? <div className="mt-5 flex items-center gap-2">{action}</div> : null}
    </div>
  );
}

export interface ErrorStateProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({
  error,
  title = 'Something went wrong',
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}
    >
      <div className="mb-4 flex size-12 items-center justify-center rounded-lg bg-error-soft text-error">
        <CircleAlert className="size-6" aria-hidden />
      </div>
      <h3 className="type-h5 text-ink">{title}</h3>
      <p className="mt-1 max-w-md type-body-md text-ink-secondary">{errorMessage(error)}</p>
      {onRetry ? (
        <Button variant="secondary" className="mt-5" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function FullPageError({ error }: { error: unknown }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-page">
      <ErrorState error={error} onRetry={() => window.location.reload()} />
    </div>
  );
}
