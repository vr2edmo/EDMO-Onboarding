import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { ExtractionEstimate, SourceWithJob } from '@tce/shared';
import { useEstimate, useStartExtraction } from '../../api/sources.ts';
import { errorMessage } from '../../api/client.ts';
import { Alert } from '../ui/Alert.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { ErrorState } from '../ui/States.tsx';
import { formatDuration, formatTokens, formatUsd, pluralize } from '../../lib/format.ts';

/** The confirmation step before extraction: what will run, what it should cost and take. */
export function EstimateDialog({
  source,
  institutionId,
  open,
  onClose,
}: {
  source: SourceWithJob;
  institutionId: string;
  open: boolean;
  onClose: () => void;
}) {
  const estimate = useEstimate(institutionId, source.id, open);
  const start = useStartExtraction(institutionId);
  const [error, setError] = useState<string | null>(null);

  const onStart = async () => {
    setError(null);
    try {
      await start.mutateAsync(source.id);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const e = estimate.data;
  const canStart = Boolean(e && !e.blocked && !e.overBudget);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Start extraction"
      description={`${source.filename} · classify every page, then extract courses from the relevant ones.`}
      width={560}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Not now
          </Button>
          <Button
            icon={<Sparkles />}
            disabled={!canStart}
            loading={start.isPending}
            onClick={() => void onStart()}
          >
            Start extraction
          </Button>
        </>
      }
    >
      {estimate.isError ? (
        <ErrorState
          error={estimate.error}
          onRetry={() => void estimate.refetch()}
          className="py-6"
        />
      ) : !e ? (
        <Spinner label="Estimating" />
      ) : (
        <EstimateBody e={e} error={error} />
      )}
    </Dialog>
  );
}

function EstimateBody({ e, error }: { e: ExtractionEstimate; error: string | null }) {
  return (
    <div className="flex flex-col gap-4">
      {e.blocked ? <Alert tone="warning">{e.blocked}</Alert> : null}
      {e.overBudget ? (
        <Alert tone="error" title="Over the job budget">
          Estimated {formatUsd(e.estimatedCostUsd)} is above the {formatUsd(e.budgetUsd)} cap
          (MAX_JOB_COST_USD). Narrow the page range on the source card or raise the cap.
        </Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
        <Stat
          label="Pages"
          value={
            e.pageRange
              ? `${e.pages} (pages ${e.pageRange.from}–${e.pageRange.to})`
              : pluralize(e.pages, 'page')
          }
        />
        <Stat
          label="Scanned pages"
          value={
            e.scannedPages === 0
              ? 'None'
              : e.scannedSkipped > 0
                ? `${e.scannedPages}, ${e.scannedSkipped} skipped (no image input)`
                : `${e.scannedPages}, sent as images`
          }
        />
        <Stat label="Classify model" value={e.classifyModel || 'not set'} mono />
        <Stat label="Extract model" value={e.extractModel || 'not set'} mono />
        <Stat
          label="Classification tokens"
          value={`${formatTokens(e.tokens.classifyInput)} in · ${formatTokens(e.tokens.classifyOutput)} out`}
        />
        <Stat
          label="Extraction tokens (up to)"
          value={`${formatTokens(e.tokens.extractInput)} in · ${formatTokens(e.tokens.extractOutput)} out`}
        />
        <Stat label="Estimated cost" value={formatUsd(e.estimatedCostUsd)} strong />
        <Stat label="Estimated time" value={`about ${formatDuration(e.estimatedSeconds)}`} strong />
      </dl>
      <p className="type-body-sm text-ink-tertiary">
        Budget cap {formatUsd(e.budgetUsd)} per job. The run stops if the running cost passes it;
        finished chunks are kept. Extraction assumes up to 60% of pages are relevant; the real cost
        is usually lower because irrelevant pages are skipped after classification.
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  mono,
  strong,
}: {
  label: string;
  value: string;
  mono?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="type-caption text-ink-tertiary">{label}</dt>
      <dd
        className={`truncate ${mono ? 'font-mono type-mono' : 'type-body-md'} ${strong ? 'font-semibold text-ink' : 'text-ink'}`}
        title={value}
      >
        {value}
      </dd>
    </div>
  );
}
