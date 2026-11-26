import { useRef, useState } from 'react';
import { FileUp, Link2 } from 'lucide-react';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { useSources } from '../api/sources.ts';
import { useJobEvents } from '../api/jobEvents.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { UploadDropzone } from '../components/sources/UploadDropzone.tsx';
import { UploadQueue } from '../components/sources/UploadQueue.tsx';
import { SourceCard } from '../components/sources/SourceCard.tsx';
import { useUploads } from '../components/sources/useUploads.ts';
import { AddUrlDialog } from '../components/sources/AddUrlDialog.tsx';

export function SourcesPage() {
  const ws = useWorkspace();
  useJobEvents(ws.id);
  const sources = useSources(ws.id);
  const { uploads, addFiles, dismiss } = useUploads(ws.id);
  const pickerRef = useRef<HTMLInputElement>(null);
  const [addingUrl, setAddingUrl] = useState(false);
  const can = useCanIn(ws.id);
  const canManage = can('catalog.manage');

  // Connector sources exist only to name a campus system in a rule conflict; they are not catalog sources.
  const catalogSources = (sources.data ?? []).filter((s) => s.type !== 'connector');
  const hasSources = catalogSources.length > 0;

  return (
    <>
      <PageHeader
        eyebrow="Sources"
        title="Sources"
        description={
          canManage
            ? 'Catalog PDFs and catalog web pages. Each source is read page by page as soon as it is uploaded; extraction runs after you confirm the estimate.'
            : 'The catalog sources this institution added. Your account can review the extracted data but not add sources or run extraction.'
        }
        actions={
          canManage ? (
            <>
              <Button variant="secondary" icon={<Link2 />} onClick={() => setAddingUrl(true)}>
                Add URL
              </Button>
              <Button icon={<FileUp />} onClick={() => pickerRef.current?.click()}>
                Upload PDF
              </Button>
              <input
                ref={pickerRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="sr-only"
                aria-label="Choose PDF files"
                onChange={(e) => {
                  addFiles(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
            </>
          ) : null
        }
      />

      <div className="flex flex-col gap-4">
        {hasSources && canManage ? <UploadDropzone compact onFiles={addFiles} /> : null}
        <UploadQueue uploads={uploads} onDismiss={dismiss} />

        {sources.isPending ? (
          <Card className="p-8">
            <Spinner label="Loading sources" />
          </Card>
        ) : sources.isError ? (
          <Card>
            <ErrorState error={sources.error} onRetry={() => void sources.refetch()} />
          </Card>
        ) : hasSources ? (
          <div className="flex flex-col gap-3">
            {catalogSources.map((s) => (
              <SourceCard key={s.id} source={s} institutionId={ws.id} canManage={canManage} />
            ))}
          </div>
        ) : !canManage ? (
          <Card>
            <EmptyState
              title="No sources yet"
              description="A Client Admin or EDMO adds the catalog PDFs or URLs; the extracted data then appears under Review."
            />
          </Card>
        ) : uploads.length === 0 ? (
          <>
            <UploadDropzone onFiles={addFiles} />
            <p className="text-center type-body-sm text-ink-tertiary">
              or{' '}
              <button
                type="button"
                onClick={() => setAddingUrl(true)}
                className="font-medium text-ink-brand hover:underline"
              >
                add the catalog site's URL
              </button>
            </p>
          </>
        ) : null}
      </div>
      <AddUrlDialog institutionId={ws.id} open={addingUrl} onClose={() => setAddingUrl(false)} />
    </>
  );
}
