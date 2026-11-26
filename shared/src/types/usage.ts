import type { InvoiceStatus, SubscriptionStatus, UsageAlertThreshold } from '../constants.js';

/** One day's usage of one product by one institution. */
export interface UsagePoint {
  /** YYYY-MM-DD, UTC. */
  day: string;
  quantity: number;
}

export interface UsageMonth {
  /** YYYY-MM, UTC. */
  month: string;
  quantity: number;
}

export interface UsageAlertRecord {
  threshold: UsageAlertThreshold;
  firedAt: string;
}

/** Usage of one product against its contract line, as the Usage screen shows it. */
export interface ProductUsage {
  product: { id: string; key: string; name: string; billableUnit: string };
  subscriptionStatus: SubscriptionStatus;
  contractLine: {
    id: string;
    contractedVolume: number;
    ratePerUnit: number;
    overageRate: number;
    startDate: string;
    endDate: string;
  } | null;
  /** Units used in the current term (or in the trailing 12 months when there is no line). */
  used: number;
  remaining: number;
  /** Share of the contracted volume used, 0–100+; null without a line. */
  percent: number | null;
  overage: number;
  overageCost: number;
  /** Average units per day over the trailing 30 days. */
  trailing30Daily: number;
  /** The day the contracted volume runs out at the trailing-30-day rate. */
  projectedRunOutDate: string | null;
  runOutState: 'none' | 'ok' | 'projected' | 'exceeded';
  daily: UsagePoint[];
  monthly: UsageMonth[];
  alerts: UsageAlertRecord[];
}

export interface UsageSummary {
  institutionId: string;
  products: ProductUsage[];
  asOf: string;
}

/** The estimate of current-period charges on the Billing screen. The invoice is authoritative. */
export interface BillingEstimate {
  lines: {
    product: { id: string; key: string; name: string; billableUnit: string };
    periodStart: string;
    periodEnd: string;
    used: number;
    contractedVolume: number;
    ratePerUnit: number;
    overage: number;
    overageRate: number;
    amount: number;
  }[];
  total: number;
  asOf: string;
}

export interface Invoice {
  id: string;
  institutionId: string;
  number: string;
  periodStart: string;
  periodEnd: string;
  amount: number;
  status: InvoiceStatus;
  file: { filename: string; sizeBytes: number; uploadedAt: string } | null;
  notes: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** What the usage API answers for a batch. */
export interface UsageIngestResult {
  accepted: number;
  duplicates: number;
  rejected: { idempotencyKey: string; reason: string }[];
}
