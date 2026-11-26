import { useRef, useState } from 'react';
import { FileText, FileUp, GitBranch, Plus } from 'lucide-react';
import type { Contract } from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { sowUrl, useContracts, useUploadSow } from '../api/contracts.ts';
import { errorMessage } from '../api/client.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Table, Td, Th, Tr } from '../components/ui/Table.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { ContractDialog } from '../components/contracts/ContractDialog.tsx';
import { formatBytes, formatDate, formatDay, formatNumber, formatUsd } from '../lib/format.ts';

/** The institution's contracts: current terms, rate card and version history. */
export function ContractPage() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const canManage = can('contracts.manage');
  const contracts = useContracts(ws.id);
  const [dialog, setDialog] = useState<{ amending: Contract | null } | null>(null);

  const current = (contracts.data ?? []).filter((c) => c.status === 'current');
  const superseded = (contracts.data ?? []).filter((c) => c.status !== 'current');

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Contract"
        description={
          canManage
            ? 'What EDMO has entered from the signed SOW. Amend it to add products or volume; every amendment is a new version.'
            : 'The products, volumes and rates in your Statement of Work, as EDMO entered them. Something wrong? Send a request.'
        }
        actions={
          canManage ? (
            <Button icon={<Plus />} onClick={() => setDialog({ amending: null })}>
              Enter contract
            </Button>
          ) : null
        }
      />
      {contracts.isPending ? (
        <Card className="p-8">
          <Spinner label="Loading contracts" />
        </Card>
      ) : contracts.isError ? (
        <Card>
          <ErrorState error={contracts.error} onRetry={() => void contracts.refetch()} />
        </Card>
      ) : contracts.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FileText aria-hidden />}
            title="No contract entered yet"
            description={
              canManage
                ? 'Enter the SOW to enable its products for the institution.'
                : 'EDMO enters your contract once the SOW is signed. Until then every product shows as "Not in contract".'
            }
            action={
              canManage ? (
                <Button icon={<Plus />} onClick={() => setDialog({ amending: null })}>
                  Enter contract
                </Button>
              ) : null
            }
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {current.map((c) => (
            <ContractCard
              key={c.id}
              contract={c}
              canManage={canManage}
              onAmend={() => setDialog({ amending: c })}
            />
          ))}
          {superseded.length > 0 ? (
            <Card>
              <CardHeader
                title="Version history"
                description="Previous versions are kept as entered."
              />
              <CardBody className="pt-3">
                <Table>
                  <thead>
                    <tr>
                      <Th>SOW</Th>
                      <Th>Version</Th>
                      <Th>Term</Th>
                      <Th>Lines</Th>
                      <Th>Entered</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {superseded.map((c) => (
                      <Tr key={c.id}>
                        <Td className="font-medium text-ink">{c.sowReference}</Td>
                        <Td>
                          <Badge tone="neutral">v{c.version}</Badge>
                        </Td>
                        <Td className="text-ink-secondary">
                          {formatDay(c.startDate)} – {formatDay(c.endDate)}
                        </Td>
                        <Td className="text-ink-secondary">
                          {c.lines
                            .map((l) => `${l.productName} (${formatNumber(l.contractedVolume)})`)
                            .join(', ') || '—'}
                        </Td>
                        <Td className="text-ink-tertiary">
                          {formatDate(c.createdAt)}
                          {c.createdBy ? ` · ${c.createdBy.name}` : ''}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </CardBody>
            </Card>
          ) : null}
        </div>
      )}
      <ContractDialog
        institutionId={ws.id}
        amending={dialog?.amending ?? null}
        open={dialog !== null}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

function ContractCard({
  contract: c,
  canManage,
  onAmend,
}: {
  contract: Contract;
  canManage: boolean;
  onAmend: () => void;
}) {
  const ws = useWorkspace();
  const upload = useUploadSow(ws.id);
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      await upload.mutateAsync({ contractId: c.id, file });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {c.sowReference}
            <Badge tone="success" dot>
              Current · v{c.version}
            </Badge>
          </span>
        }
        description={`${formatDay(c.startDate)} – ${formatDay(c.endDate)}${c.amendmentNote ? ` · Latest amendment: ${c.amendmentNote}` : ''}`}
        actions={
          <>
            {c.sowFile ? (
              <a
                href={sowUrl(ws.id, c.id)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-secondary-line bg-secondary px-3 type-body-sm font-medium text-secondary-fg hover:bg-secondary-hover"
              >
                <FileText className="size-4" aria-hidden /> SOW PDF
              </a>
            ) : null}
            {canManage ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<FileUp />}
                  loading={upload.isPending}
                  onClick={() => picker.current?.click()}
                >
                  {c.sowFile ? 'Replace SOW' : 'Upload SOW'}
                </Button>
                <input
                  ref={picker}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="sr-only"
                  aria-label="Choose the SOW PDF"
                  onChange={(e) => {
                    void onFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <Button size="sm" icon={<GitBranch />} onClick={onAmend}>
                  Amend
                </Button>
              </>
            ) : null}
          </>
        }
      />
      <CardBody className="flex flex-col gap-4 pt-4">
        {error ? <Alert tone="error">{error}</Alert> : null}
        {c.notes ? <p className="type-body-md text-ink-secondary">{c.notes}</p> : null}
        {c.sowFile ? (
          <p className="type-body-sm text-ink-tertiary">
            {c.sowFile.filename} · {formatBytes(c.sowFile.sizeBytes)} · uploaded{' '}
            {formatDate(c.sowFile.uploadedAt)}
          </p>
        ) : null}
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th>Contracted volume</Th>
              <Th>Rate</Th>
              <Th>Overage rate</Th>
              <Th>Line dates</Th>
              <Th>Sub-features</Th>
            </tr>
          </thead>
          <tbody>
            {c.lines.length === 0 ? (
              <Tr>
                <Td colSpan={6} className="text-ink-tertiary">
                  No lines on this version.
                </Td>
              </Tr>
            ) : (
              c.lines.map((l) => (
                <Tr key={l.id}>
                  <Td className="font-medium text-ink">{l.productName}</Td>
                  <Td className="text-ink">
                    {formatNumber(l.contractedVolume)} {l.billableUnit}s
                  </Td>
                  <Td className="text-ink">{formatUsd(l.ratePerUnit)}</Td>
                  <Td className="text-ink-secondary">{formatUsd(l.overageRate)}</Td>
                  <Td className="text-ink-secondary">
                    {formatDay(l.startDate)} – {formatDay(l.endDate)}
                  </Td>
                  <Td className="text-ink-secondary">{l.subFeatures.join(', ') || '—'}</Td>
                </Tr>
              ))
            )}
          </tbody>
        </Table>
      </CardBody>
    </Card>
  );
}
