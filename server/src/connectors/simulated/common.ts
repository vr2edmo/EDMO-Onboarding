import type { SimulationScenario } from '@tce/shared';
import { emptyResult, type ConnectorContext, type ConnectorResult } from '../types.js';

/**
 * What the simulated connectors share: plausible latency, deterministic sample data, the
 * real failure modes (bad credentials, timeout, field mismatch, partial failure), and
 * cooperative cancellation for the kill switch. A scenario (EDMO-only setting) decides which
 * outcome a run produces, so demos are repeatable.
 */

export class ConnectorCancelled extends Error {
  /** What the run had done before it was stopped, so the run record keeps the counts. */
  partial: ConnectorResult | null = null;
  constructor() {
    super('Stopped by the kill switch');
    this.name = 'ConnectorCancelled';
  }
}

export function scenarioOf(ctx: ConnectorContext): SimulationScenario {
  const s = ctx.scenario as SimulationScenario | null;
  return s ?? 'success';
}

/** A small deterministic PRNG so sample records look the same on every run. */
export function prng(seed: string): () => number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let s = h >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10_000) / 10_000;
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Network-like latency; the "slow" scenario stretches it so a kill switch has time to act. */
export async function latency(
  ctx: ConnectorContext,
  rand: () => number,
  perRecord = false,
): Promise<void> {
  const scenario = scenarioOf(ctx);
  const base = perRecord ? 40 + rand() * 60 : 200 + rand() * 500;
  await sleep(scenario === 'slow' ? base * 4 : base);
}

/** Before touching the campus system: the scenarios that fail at connection time. */
export async function connectOrFail(
  ctx: ConnectorContext,
  system: string,
  rand: () => number,
): Promise<void> {
  await latency(ctx, rand);
  switch (scenarioOf(ctx)) {
    case 'bad_credentials':
      throw new Error(
        `${system} rejected the credentials (HTTP 401). Check the client id and secret.`,
      );
    case 'timeout':
      await sleep(600);
      throw new Error(
        `${system} did not answer within the timeout (30 s). It may be behind a firewall EDMO cannot reach.`,
      );
    default:
      return;
  }
}

/** The field-mismatch scenario: a mapped external field the system does not have. */
export function mismatchOrNull(ctx: ConnectorContext, externalFields: string[]): string | null {
  if (scenarioOf(ctx) !== 'field_mismatch') return null;
  const mapped = Object.values(ctx.mapping).filter(Boolean);
  const missing =
    mapped.find((f) => !externalFields.includes(f)) ?? mapped[mapped.length - 1] ?? null;
  return missing;
}

/** Whether record `i` of `n` fails in the partial-failure scenario (about one in five). */
export function failsInPartial(ctx: ConnectorContext, i: number): boolean {
  return scenarioOf(ctx) === 'partial_failure' && i % 5 === 2;
}

export function finish(
  ctx: ConnectorContext,
  result: ConnectorResult,
  what: string,
): ConnectorResult {
  const c = result.counts;
  result.ok = c.failed === 0 && result.errors.length === 0;
  result.summary = `${ctx.dryRun ? 'Dry run: ' : ''}${c.read} ${what} read, ${c.written} ${ctx.dryRun ? 'would be ' : ''}written, ${c.skipped} skipped, ${c.failed} failed`;
  return result;
}

export function failed(ctx: ConnectorContext, err: unknown): ConnectorResult {
  const message = err instanceof Error ? err.message : String(err);
  const result = emptyResult(message);
  result.ok = false;
  result.errors.push({ message });
  ctx.log(`Failed: ${message}`);
  return result;
}

/** Realistic-looking identifiers with no real person behind them. */
export function fakeStudentRef(rand: () => number): string {
  return `S${Math.floor(1_000_000 + rand() * 8_999_999)}`;
}

export const COURSE_POOL = [
  'ENGL 101',
  'ENGL 102',
  'MATH 110',
  'MATH 120',
  'HIST 101',
  'BIOL 101',
  'CHEM 101',
  'PSYC 101',
  'SOCI 101',
  'SPAN 101',
  'ECON 201',
  'PHIL 101',
];
export const RECEIVING_POOL = [
  'ENGL 1301',
  'ENGL 1302',
  'MATH 1314',
  'MATH 1324',
  'HIST 1301',
  'BIOL 1406',
  'CHEM 1411',
  'PSYC 2301',
  'SOCI 1301',
  'SPAN 1411',
  'ECON 2301',
  'PHIL 1301',
];
export const SENDING_INSTITUTIONS = [
  'Riverbend CC',
  'Lakeshore CC',
  'Northside College',
  'Metro CC',
];
