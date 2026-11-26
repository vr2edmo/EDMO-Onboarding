import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button } from './Button.tsx';

export interface ToastProps {
  message: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  onClose: () => void;
}

/** One notice at the bottom of the screen, with an optional action such as Undo. */
export function Toast({ message, actionLabel, onAction, onClose }: ToastProps) {
  return createPortal(
    <div
      role="status"
      className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 shadow-raised"
    >
      <span className="type-body-sm text-ink">{message}</span>
      {actionLabel && onAction ? (
        <Button variant="secondary" size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
      <button
        type="button"
        onClick={onClose}
        aria-label="Dismiss"
        className="text-ink-tertiary hover:text-ink"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>,
    document.body,
  );
}
