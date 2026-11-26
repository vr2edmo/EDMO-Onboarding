import type {
  DeploymentMode,
  RequestStatus,
  RequestType,
  Role,
  SubscriptionStatus,
} from '../constants.js';

/** An on/off feature inside a product, contracted per line and toggled like the product. */
export interface SubFeature {
  key: string;
  name: string;
  description: string;
}

/** A product EDMO sells, as the Super Admin's catalog defines it. */
export interface Product {
  id: string;
  /** Stable slug the APIs and the stub product use, e.g. "tce". */
  key: string;
  name: string;
  shortDescription: string;
  billableUnit: string;
  deploymentModes: DeploymentMode[];
  subFeatures: SubFeature[];
  /** Where the console sends entitlement-change webhooks; null for none. */
  webhookUrl: string | null;
  /** Where the console provisions standalone product users (see PRODUCT_APIS.md); null for none. */
  provisioningUrl: string | null;
  /** Where connectors hand fetched transcript files to the product; null for none. */
  intakeUrl: string | null;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** One line of a contract: a product, its volume and rate for the term. */
export interface ContractLine {
  id: string;
  productId: string;
  productKey: string;
  productName: string;
  billableUnit: string;
  contractedVolume: number;
  ratePerUnit: number;
  overageRate: number;
  startDate: string;
  endDate: string;
  /** Sub-feature keys covered by this line. */
  subFeatures: string[];
  notes: string | null;
}

/**
 * A contract (one per SOW), versioned: an amendment creates the next version and marks the
 * previous one superseded. The current version is the single source of truth for what the
 * institution may turn on.
 */
export interface Contract {
  id: string;
  institutionId: string;
  sowReference: string;
  version: number;
  status: 'current' | 'superseded';
  startDate: string;
  endDate: string;
  notes: string | null;
  amendmentNote: string | null;
  sowFile: { filename: string; sizeBytes: number; uploadedAt: string } | null;
  lines: ContractLine[];
  supersedes: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** The institution's subscription to one product, merged with the product definition. */
export interface Subscription {
  id: string | null;
  institutionId: string;
  product: Product;
  status: SubscriptionStatus;
  /** True when the current contract has a line for this product. */
  contracted: boolean;
  contractLine: ContractLine | null;
  contractId: string | null;
  deploymentMode: DeploymentMode | null;
  crmName: string | null;
  /** Keys of the sub-features turned on. */
  enabledSubFeatures: string[];
  /** Keys of the sub-features the contract line covers. */
  contractedSubFeatures: string[];
  changedBy: { id: string; name: string } | null;
  changedAt: string | null;
  lastReason: string | null;
}

export interface RequestHistoryEntry {
  status: RequestStatus;
  /** EDMO's comment on the change, visible to the client. */
  comment: string | null;
  by: { id: string; name: string; role: Role | null };
  at: string;
}

/** A client's ask to EDMO: something outside the contract. */
export interface ProductRequest {
  id: string;
  institutionId: string;
  institutionName: string;
  type: RequestType;
  productId: string | null;
  productName: string | null;
  subFeatureKey: string | null;
  quantity: number | null;
  notes: string;
  status: RequestStatus;
  history: RequestHistoryEntry[];
  createdBy: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
}

/** A product API key as listed; the secret is shown once, at creation. */
export interface ApiKey {
  id: string;
  productId: string;
  name: string;
  /** The first characters of the key, for recognising it. */
  prefix: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface ApiKeyCreated {
  key: ApiKey;
  /** The full secret. Shown once and never stored. */
  secret: string;
}

/** One attempt to deliver an entitlement webhook to a product. */
export interface WebhookDelivery {
  id: string;
  productId: string;
  institutionId: string | null;
  event: string;
  url: string;
  status: 'delivered' | 'failed' | 'skipped';
  responseStatus: number | null;
  error: string | null;
  attemptedAt: string;
}

/** What a product reads from GET /api/v1/entitlements. */
export interface Entitlement {
  institutionId: string;
  institutionName: string;
  productKey: string;
  status: SubscriptionStatus;
  active: boolean;
  deploymentMode: DeploymentMode | null;
  crmName: string | null;
  enabledSubFeatures: string[];
  contractLine: {
    billableUnit: string;
    contractedVolume: number;
    startDate: string;
    endDate: string;
  } | null;
  changedAt: string | null;
}

/** Global settings a Super Admin manages. */
export interface ConsoleSettings {
  /** Forward new requests to EDMO's CRM by webhook. Disabled until the CRM is connected. */
  requestsCrmWebhook: { enabled: boolean; url: string | null };
  updatedAt: string | null;
}

/** An in-app notification for one user. */
export interface Notification {
  id: string;
  institutionId: string | null;
  kind: string;
  title: string;
  body: string;
  /** A console path to open. */
  href: string | null;
  readAt: string | null;
  createdAt: string;
}
