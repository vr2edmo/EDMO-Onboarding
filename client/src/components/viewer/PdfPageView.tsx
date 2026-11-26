import { useEffect, useRef } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import type { TextBox } from '@tce/shared';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import { Spinner } from '../ui/Spinner.tsx';
import { ErrorState } from '../ui/States.tsx';

// Must be set in the module that renders the components; the worker version is pinned to
// react-pdf's own pdfjs-dist (see client/package.json).
pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

export interface PdfPageViewProps {
  fileUrl: string;
  pageNumber: number;
  /** Rendered width in CSS px. */
  width: number;
  /** Page size in PDF points, for placing highlights. */
  pageSize?: { width: number; height: number } | null;
  /** Boxes in PDF points (top-left origin) to highlight on this page. */
  highlights?: TextBox[];
  onDocumentLoad?: (numPages: number) => void;
}

/** One page of a PDF rendered by pdf.js, with a selectable text layer and quote highlights. */
export function PdfPageView({
  fileUrl,
  pageNumber,
  width,
  pageSize,
  highlights = [],
  onDocumentLoad,
}: PdfPageViewProps) {
  const firstBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    firstBox.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlights, pageNumber]);
  const scale =
    pageSize && pageSize.width > 0 ? Math.max(200, Math.floor(width)) / pageSize.width : 0;

  return (
    <Document
      file={fileUrl}
      suspense={false}
      loading={<Spinner label="Loading PDF" />}
      error={<ErrorState error={new Error('The PDF could not be loaded')} title="Viewer error" />}
      onLoadSuccess={(doc) => onDocumentLoad?.(doc.numPages)}
      className="flex justify-center"
    >
      <div className="relative">
        <Page
          pageNumber={pageNumber}
          width={Math.max(200, Math.floor(width))}
          renderAnnotationLayer={false}
          renderTextLayer
          suspense={false}
          loading={<Spinner label={`Rendering page ${pageNumber}`} />}
          className="bg-surface shadow-raised"
        />
        {scale > 0
          ? highlights.map((b, i) => (
              <div
                key={i}
                ref={i === 0 ? firstBox : undefined}
                aria-hidden
                className="pointer-events-none absolute rounded-xs border border-warning-solid bg-warning-solid/25"
                style={{
                  left: b.x * scale - 2,
                  top: b.y * scale - 2,
                  width: b.w * scale + 4,
                  height: b.h * scale + 4,
                }}
              />
            ))
          : null}
      </div>
    </Document>
  );
}
