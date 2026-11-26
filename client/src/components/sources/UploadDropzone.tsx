import { useRef, useState, type DragEvent } from 'react';
import { FileUp } from 'lucide-react';
import { UPLOAD_LIMITS } from '@tce/shared';
import { Button } from '../ui/Button.tsx';
import { cn } from '../../lib/cn.ts';

export interface UploadDropzoneProps {
  onFiles: (files: File[]) => void;
  /** One-line bar for pages that already have sources. */
  compact?: boolean;
  className?: string;
}

/** Drag-and-drop area plus a file picker. Accepts several PDFs at once. */
export function UploadDropzone({ onFiles, compact, className }: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const pick = (list: FileList | null) => {
    if (!list) return;
    onFiles(Array.from(list));
    if (inputRef.current) inputRef.current.value = '';
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    pick(e.dataTransfer.files);
  };
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    setOver(true);
  };

  const limits = `PDF only · up to ${UPLOAD_LIMITS.maxFileBytes / 1024 / 1024} MB and ${UPLOAD_LIMITS.maxPages.toLocaleString()} pages each`;

  return (
    <div
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={() => setOver(false)}
      className={cn(
        'rounded-lg border-2 border-dashed transition-colors',
        over ? 'border-line-focus bg-brand-soft' : 'border-line bg-surface',
        compact
          ? 'flex items-center justify-between gap-4 px-5 py-3'
          : 'flex flex-col items-center px-6 py-10 text-center',
        className,
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="sr-only"
        onChange={(e) => pick(e.target.files)}
        aria-label="Choose PDF files"
      />
      {compact ? (
        <>
          <p className="flex items-center gap-3 type-body-md text-ink-secondary">
            <FileUp className="size-5 text-ink-tertiary" aria-hidden />
            Drop more catalog PDFs here
            <span className="type-body-sm text-ink-tertiary">· {limits}</span>
          </p>
          <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
            Browse files
          </Button>
        </>
      ) : (
        <>
          <div className="mb-4 flex size-12 items-center justify-center rounded-lg bg-brand-soft text-ink-brand">
            <FileUp className="size-6" aria-hidden />
          </div>
          <h3 className="type-h5 text-ink">Drop catalog PDFs here</h3>
          <p className="mt-1 max-w-md type-body-md text-ink-secondary">
            The course catalog, program catalog, transfer guide: upload them all. Each one is read
            page by page as soon as it lands.
          </p>
          <p className="mt-1 type-body-sm text-ink-tertiary">{limits}</p>
          <Button className="mt-5" icon={<FileUp />} onClick={() => inputRef.current?.click()}>
            Choose PDFs
          </Button>
        </>
      )}
    </div>
  );
}
