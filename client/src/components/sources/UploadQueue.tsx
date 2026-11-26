import { CircleAlert, CircleCheck, FileText, Info, X } from 'lucide-react';
import { ProgressBar } from '../ui/ProgressBar.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { formatBytes, formatPercent } from '../../lib/format.ts';
import type { UploadItem } from './useUploads.ts';

export function UploadQueue({
  uploads,
  onDismiss,
}: {
  uploads: UploadItem[];
  onDismiss: (id: string) => void;
}) {
  if (uploads.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label="Uploads in progress">
      {uploads.map((u) => (
        <li
          key={u.id}
          className="flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3 shadow-card"
        >
          <FileText className="size-5 shrink-0 text-ink-tertiary" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <p className="truncate type-body-md font-medium text-ink">{u.name}</p>
              <span className="shrink-0 type-body-sm text-ink-tertiary">{formatBytes(u.size)}</span>
            </div>
            {u.state === 'uploading' ? (
              <div className="mt-1.5 flex items-center gap-3">
                <ProgressBar value={u.progress} label={`Uploading ${u.name}`} className="flex-1" />
                <span className="w-10 text-right type-body-sm text-ink-tertiary">
                  {formatPercent(u.progress)}
                </span>
              </div>
            ) : u.state === 'processing' ? (
              <Spinner className="mt-1" label="Checking the file and counting pages" />
            ) : u.state === 'done' ? (
              <p className="mt-1 flex items-center gap-1.5 type-body-sm text-success">
                <CircleCheck className="size-4" aria-hidden /> Uploaded. Reading pages now.
              </p>
            ) : u.state === 'reused' ? (
              <p className="mt-1 flex items-center gap-1.5 type-body-sm text-info">
                <Info className="size-4" aria-hidden /> {u.message}
              </p>
            ) : (
              <p className="mt-1 flex items-center gap-1.5 type-body-sm text-error" role="alert">
                <CircleAlert className="size-4" aria-hidden /> {u.message}
              </p>
            )}
          </div>
          {u.state === 'reused' || u.state === 'error' ? (
            <button
              type="button"
              onClick={() => onDismiss(u.id)}
              aria-label="Dismiss"
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-tertiary hover:bg-ghost-hover hover:text-ink"
            >
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
