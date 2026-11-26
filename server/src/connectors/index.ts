import type { ConnectorDefinition } from './types.js';
import { sftpConnector } from './sftp/index.js';
import { onbaseConnector } from './simulated/onbase.js';
import { anthologyConnector } from './simulated/anthology.js';
import { bannerConnector } from './simulated/banner.js';
import { tesConnector } from './simulated/tes.js';

/** Every connector the console offers. A new campus system is one more entry here. */
export const CONNECTOR_DEFINITIONS: ConnectorDefinition[] = [
  onbaseConnector,
  anthologyConnector,
  bannerConnector,
  tesConnector,
  sftpConnector,
];

export function definitionById(id: string): ConnectorDefinition | null {
  return CONNECTOR_DEFINITIONS.find((d) => d.id === id) ?? null;
}

/** Writes to the campus system: the go-live guardrails apply. */
export function isWriteConnector(def: ConnectorDefinition): boolean {
  return def.capabilities.includes('write_results') || def.capabilities.includes('sync_rules');
}
