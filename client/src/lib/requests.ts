import { REQUEST_TYPE_LABELS, type ProductRequest } from '@tce/shared';
import { formatNumber } from './format.ts';

/** One line naming a request: its type, product and quantity or sub-feature. */
export function requestTitle(r: ProductRequest): string {
  const base = r.productName
    ? `${REQUEST_TYPE_LABELS[r.type]}: ${r.productName}`
    : REQUEST_TYPE_LABELS[r.type];
  if (r.type === 'more_volume' && r.quantity) return `${base} (+${formatNumber(r.quantity)})`;
  if (r.subFeatureKey) return `${base} · ${r.subFeatureKey}`;
  return base;
}
