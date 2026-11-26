import { useState } from 'react';
import { Link } from 'react-router';
import { FileText, Plus, Receipt } from 'lucide-react';
import {
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  type Invoice,
  type InvoiceStatus,
} from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { useContracts } from '../api/contracts.ts';
import { invoiceFileUrl, useBillingEstimate, useInvoices, useUpdateInvoice } from '../api/usage.ts';
import { errorMessage } from '../api/client.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { Select } from '../components/ui/Input.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { Table, Td, Th, Tr } from '../components/ui/Table.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { InvoiceDialog } from '../components/billing/InvoiceDialog.tsx';
import { formatDate, formatDay, formatNumber, formatUsd } from '../lib/format.ts';

const STATUS_TONES: Record<InvoiceStatus, BadgeTone> = {
  issued: 'info',
  paid: 'success',
  overdue: 'error',
};

/** Contract summary, rate card, invoices and the current-period estimate. */
export function BillingPage() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const canManage = can('invoices.manage');
  const contracts = useContracts(ws.id);
  const estimate = useBillingEstimate(ws.id);
  const invoices = useInvoices(ws.id);
  const [uploading, setUploading] = useState(false);
  const current = (contracts.data ?? []).filter((c) => c.status === 'current');

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Billing"
        description="Your contract terms and rate card, the invoices EDMO has issued, and an estimate of the current period. The invoice is authoritative."
        actions={
          canManage ? (
            <Button icon={<Plus />} onClick={() => setUploading(true)}>
              Upload invoice
            </Button>
          ) : null
        }
      />
      <div className="grid grid-cols-12 gap-6">
        <Card className="col-span-7">
          <CardHeader
            title="Contract and rate card"
            description={
              current.length
                ? `${current.map((c) => `${c.sowReference} v${c.version}`).join(', ')}`
                : 'No contract entered yet'
            }
            actions={
              <Link
                to={`/w/${ws.id}/contract`}
                className="type-body-sm font-medium text-ink-brand hover:underline"
              >
                Full contract
              </Link>
            }
          />
          <CardBody className="pt-3">
            {contracts.isPending ? (
              <Spinner label="Loading contract" />
            ) : contracts.isError ? (
              <Alert tone="error">{errorMessage(contracts.error)}</Alert>
            ) : current.length === 0 ? (
              <p className="type-body-md text-ink-tertiary">
                EDMO enters the contract once the SOW is signed.
              </p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Product</Th>
                    <Th>Volume</Th>
                    <Th>Rate</Th>
                    <Th>Overage</Th>
                    <Th>Term</Th>
                  </tr>
                </thead>
                <tbody>
                  {current.flatMap((c) =>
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
                      </Tr>
                    )),
                  )}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>

        <Card className="col-span-5">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                Current period <Badge tone="warning">Estimate</Badge>
              </span>
            }
            description="Usage × rate, plus overage at the overage rate. Not an invoice."
          />
          <CardBody className="pt-3">
            {estimate.isPending ? (
              <Spinner label="Estimating" />
            ) : estimate.isError ? (
              <Alert tone="error">{errorMessage(estimate.error)}</Alert>
            ) : estimate.data.lines.length === 0 ? (
              <p className="type-body-md text-ink-tertiary">
                Nothing to estimate without a contract line.
              </p>
            ) : (
              <>
                <ul className="divide-y divide-line-subtle">
                  {estimate.data.lines.map((l) => (
                    <li
                      key={l.product.id}
                      className="flex items-start justify-between gap-3 py-2 first:pt-0"
                    >
                      <div className="min-w-0">
                        <p className="type-body-md font-medium text-ink">{l.product.name}</p>
                        <p className="type-body-sm text-ink-tertiary">
                          {formatNumber(Math.min(l.used, l.contractedVolume))} ×{' '}
                          {formatUsd(l.ratePerUnit)}
                          {l.overage > 0
                            ? ` + ${formatNumber(l.overage)} over × ${formatUsd(l.overageRate)}`
                            : ''}
                        </p>
                      </div>
                      <p className="shrink-0 type-body-md font-semibold text-ink">
                        {formatUsd(l.amount)}
                      </p>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
                  <p className="type-body-sm text-ink-secondary">
                    Estimated total · as of {formatDate(estimate.data.asOf)}
                  </p>
                  <p className="type-h3 text-ink">{formatUsd(estimate.data.total)}</p>
                </div>
              </>
            )}
          </CardBody>
        </Card>

        <Card className="col-span-12">
          <CardHeader
            title="Invoices"
            description="Issued by EDMO. Download the PDF, or ask your EDMO contact about a line."
          />
          <CardBody className="pt-3">
            {invoices.isPending ? (
              <Spinner label="Loading invoices" />
            ) : invoices.isError ? (
              <ErrorState error={invoices.error} onRetry={() => void invoices.refetch()} />
            ) : invoices.data.length === 0 ? (
              <EmptyState icon={<Receipt aria-hidden />} title="No invoices yet" className="py-8" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Number</Th>
                    <Th>Period</Th>
                    <Th>Amount</Th>
                    <Th>Status</Th>
                    <Th>Issued</Th>
                    <Th className="text-right">PDF</Th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.data.map((inv) => (
                    <InvoiceRow key={inv.id} invoice={inv} canManage={canManage} />
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>
      </div>
      <InvoiceDialog institutionId={ws.id} open={uploading} onClose={() => setUploading(false)} />
    </>
  );
}

function InvoiceRow({ invoice: inv, canManage }: { invoice: Invoice; canManage: boolean }) {
  const ws = useWorkspace();
  const update = useUpdateInvoice(ws.id);
  return (
    <Tr>
      <Td className="font-medium text-ink">{inv.number}</Td>
      <Td className="text-ink-secondary">
        {formatDay(inv.periodStart)} – {formatDay(inv.periodEnd)}
      </Td>
      <Td className="text-ink">{formatUsd(inv.amount)}</Td>
      <Td>
        {canManage ? (
          <Select
            value={inv.status}
            onChange={(e) =>
              void update.mutateAsync({ id: inv.id, status: e.target.value as InvoiceStatus })
            }
            className="h-8 w-32"
            aria-label={`Status of ${inv.number}`}
          >
            {INVOICE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {INVOICE_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        ) : (
          <Badge tone={STATUS_TONES[inv.status]}>{INVOICE_STATUS_LABELS[inv.status]}</Badge>
        )}
      </Td>
      <Td className="text-ink-tertiary">{formatDate(inv.createdAt)}</Td>
      <Td className="text-right">
        {inv.file ? (
          <a
            href={invoiceFileUrl(ws.id, inv.id)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 type-body-sm font-medium text-ink-brand hover:underline"
          >
            <FileText className="size-4" aria-hidden /> {inv.file.filename}
          </a>
        ) : (
          <span className="type-body-sm text-ink-tertiary">—</span>
        )}
      </Td>
    </Tr>
  );
}
