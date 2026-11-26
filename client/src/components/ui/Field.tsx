import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';

export interface FieldProps {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}

/** Label, control and hint/error, stacked on the 4px grid. */
export function Field({ label, htmlFor, hint, error, required, className, children }: FieldProps) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="type-caption text-ink-secondary">
        {label}
        {required ? (
          <span className="ml-0.5 text-error" aria-hidden>
            *
          </span>
        ) : null}
      </label>
      {children}
      {error ? (
        <p className="type-body-sm text-error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="type-body-sm text-ink-tertiary">{hint}</p>
      ) : null}
    </div>
  );
}
