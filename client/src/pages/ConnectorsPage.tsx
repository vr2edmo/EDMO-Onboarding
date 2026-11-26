import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Cable, GitCompareArrows, Plus } from 'lucide-react';
import {
  CONNECTOR_CAPABILITY_LABELS,
  CONNECTOR_SCHEDULE_LABELS,
  INTEGRATION_PATTERN_LABELS,
  type ConnectorDefinition,
  type RuleConflict,
} from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import {
  useConnectorDefinitions,
  useConnectors,
  useCreateConnector,
  useRuleConflicts,
} from '../api/connectors.ts';
import { errorMessage } from '../api/client.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Dialog } from '../components/ui/Dialog.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { Table, Td, Th, Tr } from '../components/ui/Table.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { ConnectorStatusBadge, SimulatedBadge } from '../components/connectors/ConnectorBadges.tsx';
import { formatRelativeTime, formatValue } from '../lib/format.ts';
import { CardBody, CardHeader } from '../components/ui/Card.tsx';

/** The institution's connectors with their health, and the entry to the setup wizard. */
export function ConnectorsPage() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const canManage = can('connectors.manage');
  const connectors = useConnectors(ws.id);
  const [choosing, setChoosing] = useState(false);

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Connectors"
        description="Connections to your campus systems: where transcripts come from, where results go, and how articulation rules stay in sync. Simulated connectors are marked; they behave like the real thing but reach nothing."
        actions={
          canManage ? (
            <Button icon={<Plus />} onClick={() => setChoosing(true)}>
              Add connector
            </Button>
          ) : null
        }
      />
      {connectors.isPending ? (
        <Card className="p-8">
          <Spinner label="Loading connectors" />
        </Card>
      ) : connectors.isError ? (
        <Card>
          <ErrorState error={connectors.error} onRetry={() => void connectors.refetch()} />
        </Card>
      ) : connectors.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Cable aria-hidden />}
            title="No connectors yet"
            description="Set one up yourself, or invite your IT staff to do it from inside the wizard."
            action={
              canManage ? (
                <Button icon={<Plus />} onClick={() => setChoosing(true)}>
                  Add connector
                </Button>
              ) : null
            }
          />
        </Card>
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Connector</Th>
                <Th>Status</Th>
                <Th>Environment</Th>
                <Th>Schedule</Th>
                <Th>Last run</Th>
                <Th>Next run</Th>
                <Th>Error rate</Th>
              </tr>
            </thead>
            <tbody>
              {connectors.data.map((c) => (
                <Tr key={c.id}>
                  <Td>
                    <Link
                      to={`/w/${ws.id}/connectors/${c.id}`}
                      className="font-semibold text-ink-brand hover:underline"
                    >
                      {c.name}
                    </Link>
                    <p className="flex items-center gap-1.5 type-body-sm text-ink-tertiary">
                      {c.definition.vendor} ·{' '}
                      {c.pattern ? INTEGRATION_PATTERN_LABELS[c.pattern] : 'pattern not chosen'}
                      <SimulatedBadge simulated={c.definition.simulated} />
                    </p>
                  </Td>
                  <Td>
                    <ConnectorStatusBadge status={c.status} />
                  </Td>
                  <Td>
                    <Badge tone={c.environment === 'production' ? 'brand' : 'neutral'}>
                      {c.environment}
                    </Badge>
                  </Td>
                  <Td className="text-ink-secondary">{CONNECTOR_SCHEDULE_LABELS[c.schedule]}</Td>
                  <Td className="text-ink-secondary">
                    {c.lastRun ? (
                      <>
                        {formatRelativeTime(c.lastRun.startedAt)} ·{' '}
                        <span className="text-ink">{c.lastRun.summary}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td className="text-ink-secondary">
                    {c.nextRunAt ? formatRelativeTime(c.nextRunAt).replace(' ago', '') : '—'}
                  </Td>
                  <Td className="text-ink-secondary">{Math.round(c.recentErrorRate * 100)}%</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      <ConflictQueue institutionId={ws.id} />
      <ChooseConnectorDialog
        institutionId={ws.id}
        open={choosing}
        onClose={() => setChoosing(false)}
      />
    </>
  );
}

/**
 * Rules where a campus system and EDMO disagree. Nothing was overwritten; a person picks a
 * side in Review, where both values are shown.
 */
function ConflictQueue({ institutionId }: { institutionId: string }) {
  const conflicts = useRuleConflicts(institutionId);
  if (conflicts.isPending || conflicts.isError) return null;
  const items: RuleConflict[] = conflicts.data;
  return (
    <Card className="mt-6">
      <CardHeader
        title={`Rule conflicts${items.length ? ` (${items.length})` : ''}`}
        description="A rule sync found a campus system's rule that differs from EDMO's. Neither side was changed; pick one in Review."
      />
      <CardBody className="pt-3">
        {items.length === 0 ? (
          <p className="flex items-center gap-2 type-body-sm text-ink-tertiary">
            <GitCompareArrows className="size-4" aria-hidden />
            No open conflicts.
          </p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Rule</Th>
                <Th>Field</Th>
                <Th>EDMO</Th>
                <Th>Campus system</Th>
                <Th>From</Th>
                <Th className="text-right">Resolve</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <Tr key={`${x.recordId}-${x.field}-${x.sourceId}`}>
                  <Td className="font-medium text-ink">{x.key}</Td>
                  <Td className="text-ink-secondary">{x.field}</Td>
                  <Td className="text-ink">{formatValue(x.edmoValue)}</Td>
                  <Td className="text-ink">{formatValue(x.externalValue)}</Td>
                  <Td>
                    <span className="flex items-center gap-2">
                      <Link
                        to={`/w/${institutionId}/connectors/${x.connectorId}`}
                        className="text-brand hover:underline"
                      >
                        {x.connectorName}
                      </Link>
                      <SimulatedBadge simulated={x.simulated} />
                    </span>
                  </Td>
                  <Td className="text-right">
                    <Link
                      to={`/w/${institutionId}/review?bucket=equivalency&record=${x.recordId}`}
                      className="text-brand hover:underline"
                    >
                      Open in Review
                    </Link>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardBody>
    </Card>
  );
}

/** Wizard step 1: choose the connector. The rest of the wizard lives on the connector's page. */
function ChooseConnectorDialog({
  institutionId,
  open,
  onClose,
}: {
  institutionId: string;
  open: boolean;
  onClose: () => void;
}) {
  const definitions = useConnectorDefinitions(institutionId);
  const create = useCreateConnector(institutionId);
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  async function choose(d: ConnectorDefinition) {
    setError(null);
    try {
      const result = await create.mutateAsync({ definitionId: d.id });
      onClose();
      navigate(`/w/${institutionId}/connectors/${result.connector.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Choose a connector"
      description="Step 1 of 8. New connectors start in sandbox."
      width={640}
    >
      {error ? (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      ) : null}
      {definitions.isPending ? (
        <Spinner label="Loading connectors" />
      ) : definitions.isError ? (
        <Alert tone="error">{errorMessage(definitions.error)}</Alert>
      ) : (
        <ul className="flex flex-col gap-2">
          {definitions.data.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                disabled={create.isPending}
                onClick={() => void choose(d)}
                className="flex w-full items-start gap-3 rounded-md border border-line p-3 text-left transition-colors hover:border-line-strong hover:bg-page"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-ink-brand">
                  <Cable className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="type-body-md font-semibold text-ink">{d.name}</span>
                    <SimulatedBadge simulated={d.simulated} />
                  </span>
                  <span className="block type-body-sm text-ink-secondary">{d.description}</span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    {d.capabilities.map((c) => (
                      <Badge key={c} tone="neutral">
                        {CONNECTOR_CAPABILITY_LABELS[c]}
                      </Badge>
                    ))}
                    {d.patterns.map((p) => (
                      <Badge key={p} tone="info">
                        {INTEGRATION_PATTERN_LABELS[p]}
                      </Badge>
                    ))}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
