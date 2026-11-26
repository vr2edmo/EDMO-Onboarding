import type {
  ConnectorCapability,
  ConnectorDefinition as ConnectorDefinitionDto,
  ConnectorEnvironment,
  IntegrationPattern,
  MappingField,
  SettingsField,
} from '@tce/shared';

/** The outcome every connector method returns. */
export interface ConnectorResult {
  ok: boolean;
  /** One plain-language line for the UI. */
  summary: string;
  counts: { read: number; written: number; skipped: number; failed: number };
  /** Sample records (the service keeps at most 50 and redacts secrets). */
  records: Record<string, unknown>[];
  errors: { message: string; record?: string }[];
}

export interface RulesImportOutcome {
  created: number;
  skipped: number;
  failed: number;
  errors: { message: string; record?: string }[];
}

export interface RuleSyncOptions {
  sourceOfTruth: 'manual' | 'edmo' | 'external';
  /** The campus system's name, for the conflict queue and logs. */
  systemName: string;
  dryRun: boolean;
  /** Called before each rule; a place to add latency and check the kill switch. */
  onRecord?: () => Promise<void>;
}

export interface RuleSyncOutcome {
  imported: number;
  unchanged: number;
  conflicts: number;
  pushed: number;
  updated: number;
  failed: number;
  errors: { message: string; record?: string }[];
  records: Record<string, unknown>[];
}

/** What the console offers a connector while it runs; definitions never import models. */
export interface ConnectorServices {
  /** Import articulation rules (already mapped to EDMO fields) into the catalog. */
  importRules(rows: Record<string, string>[]): Promise<RulesImportOutcome>;
  /** EDMO's current equivalency rules, for exporting to the campus system. */
  exportRules(): Promise<Record<string, string>[]>;
  /** Hand a fetched transcript file to the product. The console keeps no copy. */
  sendTranscript(file: {
    name: string;
    bytes: Buffer;
  }): Promise<{ ok: boolean; error: string | null }>;
  /**
   * Two-way rule sync: compare the campus system's rules (mapped to EDMO fields) with EDMO's.
   * New rules are imported; identical ones skipped; differing ones go to the conflict queue,
   * are pushed to the system, or update EDMO, per the source of truth. Nothing is overwritten
   * silently, and verified fields are never overwritten at all.
   */
  syncRules(rows: Record<string, string>[], options: RuleSyncOptions): Promise<RuleSyncOutcome>;
}

export interface ConnectorContext {
  institutionId: string;
  connectorId: string;
  environment: ConnectorEnvironment;
  pattern: IntegrationPattern;
  /** Non-secret and secret settings together, decrypted. Never log this object. */
  settings: Record<string, string | number | boolean | null>;
  /** EDMO field → external field. */
  mapping: Record<string, string>;
  /** Simulated connectors: which outcome to produce. */
  scenario: string | null;
  /** A dry run reads and reports but writes nothing to the campus system or the product. */
  dryRun: boolean;
  /** Per-connector state the definition may keep between runs (e.g. files already fetched). */
  state: Record<string, unknown>;
  log(message: string): void;
  /** Throws `ConnectorCancelled` when the kill switch was pulled; call it between records. */
  checkCancelled(): Promise<void>;
  services: ConnectorServices;
}

/**
 * A connector definition: identity, capabilities, the settings form and field mapping it
 * needs, and the three methods. A sixth campus system is a new folder exporting one of these.
 */
export interface ConnectorDefinition {
  id: string;
  name: string;
  vendor: string;
  description: string;
  logo: string | null;
  simulated: boolean;
  capabilities: ConnectorCapability[];
  patterns: IntegrationPattern[];
  settingsFields: SettingsField[];
  mapping: { external: MappingField[]; edmo: MappingField[]; defaults: Record<string, string> };
  scenarios: { value: string; label: string }[] | null;
  testConnection(ctx: ConnectorContext): Promise<ConnectorResult>;
  dryRun(ctx: ConnectorContext): Promise<ConnectorResult>;
  run(ctx: ConnectorContext): Promise<ConnectorResult>;
}

export function toDefinitionDto(d: ConnectorDefinition): ConnectorDefinitionDto {
  return {
    id: d.id,
    name: d.name,
    vendor: d.vendor,
    description: d.description,
    logo: d.logo,
    simulated: d.simulated,
    capabilities: [...d.capabilities],
    patterns: [...d.patterns],
    settingsFields: d.settingsFields,
    mapping: d.mapping,
    scenarios: d.scenarios,
  };
}

export function emptyResult(summary = ''): ConnectorResult {
  return {
    ok: true,
    summary,
    counts: { read: 0, written: 0, skipped: 0, failed: 0 },
    records: [],
    errors: [],
  };
}

/** A settings field definition with the usual defaults filled in. */
export function field(
  partial: Pick<SettingsField, 'key' | 'label' | 'type'> & Partial<SettingsField>,
): SettingsField {
  return {
    required: false,
    help: null,
    placeholder: null,
    options: null,
    patterns: null,
    defaultValue: null,
    ...partial,
  };
}
