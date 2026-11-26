import { FlaskConical } from 'lucide-react';
import { CONNECTOR_STATUS_LABELS, type ConnectorStatus } from '@tce/shared';
import { Badge, type BadgeTone } from '../ui/Badge.tsx';

const TONES: Record<ConnectorStatus, BadgeTone> = {
  not_configured: 'neutral',
  healthy: 'success',
  degraded: 'warning',
  failing: 'error',
  paused: 'neutral',
};

export function ConnectorStatusBadge({ status }: { status: ConnectorStatus }) {
  return (
    <Badge tone={TONES[status]} dot={status === 'healthy'}>
      {CONNECTOR_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Every simulated connector carries this wherever it appears. */
export function SimulatedBadge({ simulated }: { simulated: boolean }) {
  if (!simulated) return null;
  return (
    <Badge
      tone="warning"
      title="This connector is simulated: EDMO has no sandbox access to the real system yet."
    >
      <FlaskConical className="size-3" aria-hidden /> Simulated
    </Badge>
  );
}
