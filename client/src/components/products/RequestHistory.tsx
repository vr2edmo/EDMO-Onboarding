import {
  REQUEST_STATUS_LABELS,
  ROLE_LABELS,
  type ProductRequest,
  type RequestStatus,
} from '@tce/shared';
import { Badge, type BadgeTone } from '../ui/Badge.tsx';
import { formatRelativeTime } from '../../lib/format.ts';

const REQUEST_STATUS_TONES: Record<RequestStatus, BadgeTone> = {
  submitted: 'info',
  in_discussion: 'brand',
  quoted: 'warning',
  approved: 'success',
  declined: 'neutral',
};

export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  return <Badge tone={REQUEST_STATUS_TONES[status]}>{REQUEST_STATUS_LABELS[status]}</Badge>;
}

/** Every status change on a request, newest first, with EDMO's comment. */
export function RequestHistory({ request }: { request: ProductRequest }) {
  const entries = [...request.history].reverse();
  return (
    <ol className="flex flex-col gap-3">
      {entries.map((h, i) => (
        <li key={`${h.at}-${i}`} className="flex gap-3">
          <div className="w-28 shrink-0">
            <RequestStatusBadge status={h.status} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="type-body-sm text-ink">
              <span className="font-medium">{h.by.name}</span>
              {h.by.role ? (
                <span className="ml-1.5 text-ink-tertiary">{ROLE_LABELS[h.by.role]}</span>
              ) : null}
              <span className="mx-1.5 text-ink-tertiary">·</span>
              <span className="text-ink-tertiary" title={new Date(h.at).toLocaleString()}>
                {formatRelativeTime(h.at)}
              </span>
            </p>
            {h.comment ? (
              <p className="mt-0.5 type-body-md text-ink-secondary">{h.comment}</p>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
