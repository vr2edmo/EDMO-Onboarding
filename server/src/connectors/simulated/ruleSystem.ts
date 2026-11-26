import type { SettingsField } from '@tce/shared';
import {
  emptyResult,
  field,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorResult,
} from '../types.js';
import {
  ConnectorCancelled,
  COURSE_POOL,
  RECEIVING_POOL,
  SENDING_INSTITUTIONS,
  connectOrFail,
  failed,
  finish,
  latency,
  mismatchOrNull,
  prng,
} from './common.js';

/**
 * Banner and TES share one shape: a two-way articulation-rule sync. Each run pulls the campus
 * system's rules (simulated, deterministic, with a few that differ from EDMO's), hands them
 * to the console's rule sync, which imports new ones, skips identical ones and, depending on
 * the source-of-truth setting, queues a conflict, pushes EDMO's version, or takes the
 * system's; then pushes back (simulated) whatever EDMO wins.
 */

const EXTERNAL = [
  'sending_institution',
  'sending_course',
  'sending_title',
  'sending_credits',
  'receiving_courses',
  'receiving_credits',
  'min_grade',
  'effective_term',
  'end_term',
  'notes',
];

const SOURCE_OF_TRUTH_FIELD = field({
  key: 'sourceOfTruth',
  label: 'Source of truth for rules',
  type: 'select',
  required: true,
  defaultValue: 'manual',
  options: [
    { value: 'manual', label: 'Manual review: differences go to the conflict queue' },
    { value: 'edmo', label: "EDMO's rules win: pushed to the campus system" },
    { value: 'external', label: "The campus system's rules win: EDMO is updated" },
  ],
  help: 'With manual review nothing is overwritten silently.',
});

export const RULE_MAPPING = {
  external: EXTERNAL.map((key) => ({
    key,
    label: key,
    required: ['sending_institution', 'sending_course', 'receiving_courses'].includes(key),
    help: key === 'receiving_courses' ? 'Several codes separated by ;' : null,
  })),
  edmo: [
    { key: 'sendingInstitution', label: 'Sending institution', required: true, help: null },
    { key: 'sendingCourseCode', label: 'Sending course code', required: true, help: null },
    { key: 'sendingCourseTitle', label: 'Sending course title', required: false, help: null },
    { key: 'sendingCredits', label: 'Sending credits', required: false, help: null },
    {
      key: 'receivingCourseCodes',
      label: 'Receiving course codes',
      required: true,
      help: 'Several codes separated by ;',
    },
    { key: 'receivingCredits', label: 'Receiving credits', required: false, help: null },
    { key: 'minGrade', label: 'Minimum grade', required: false, help: null },
    { key: 'effectiveTerm', label: 'Effective term', required: false, help: null },
    { key: 'endTerm', label: 'End term', required: false, help: null },
    { key: 'notes', label: 'Notes', required: false, help: null },
  ],
  defaults: {
    sendingInstitution: 'sending_institution',
    sendingCourseCode: 'sending_course',
    sendingCourseTitle: 'sending_title',
    sendingCredits: 'sending_credits',
    receivingCourseCodes: 'receiving_courses',
    receivingCredits: 'receiving_credits',
    minGrade: 'min_grade',
    effectiveTerm: 'effective_term',
    endTerm: 'end_term',
    notes: 'notes',
  },
};

/** The campus system's rules: a stable sample per connector, with the pool's first rules differing from a typical EDMO import. */
export function sampleExternalRules(seed: string, count = 10): Record<string, string>[] {
  const rand = prng(seed);
  const rows: Record<string, string>[] = [];
  for (let i = 0; i < count; i++) {
    const k = i % COURSE_POOL.length;
    rows.push({
      sendingInstitution: SENDING_INSTITUTIONS[i % SENDING_INSTITUTIONS.length]!,
      sendingCourseCode: COURSE_POOL[k]!,
      sendingCourseTitle: `${COURSE_POOL[k]} (campus system title)`,
      sendingCredits: '3',
      // The first two rules point at a different receiving course than EDMO's catalog import would.
      receivingCourseCodes:
        i < 2 ? RECEIVING_POOL[(k + 1) % RECEIVING_POOL.length]! : RECEIVING_POOL[k]!,
      receivingCredits: '3',
      minGrade: rand() > 0.5 ? 'C' : 'C-',
      effectiveTerm: 'Fall 2026',
      endTerm: '',
      notes: '',
    });
  }
  return rows;
}

export function ruleSystemConnector(options: {
  id: string;
  name: string;
  vendor: string;
  description: string;
  patterns: ConnectorDefinition['patterns'];
  settingsFields: SettingsField[];
  systemName: string;
}): ConnectorDefinition {
  return {
    id: options.id,
    name: options.name,
    vendor: options.vendor,
    description: options.description,
    logo: null,
    simulated: true,
    capabilities: ['sync_rules'],
    patterns: options.patterns,
    settingsFields: [...options.settingsFields, SOURCE_OF_TRUTH_FIELD],
    mapping: RULE_MAPPING,
    scenarios: [
      { value: 'success', label: 'Success' },
      { value: 'bad_credentials', label: 'Bad credentials' },
      { value: 'timeout', label: 'Timeout' },
      { value: 'field_mismatch', label: 'Field mismatch' },
      { value: 'slow', label: 'Slow (for the kill switch)' },
    ],

    async testConnection(ctx) {
      const rand = prng(ctx.connectorId);
      try {
        ctx.log(
          `Connecting to ${options.systemName} (${ctx.pattern}) in ${ctx.environment} (simulated)`,
        );
        await connectOrFail(ctx, options.systemName, rand);
        const result = emptyResult(
          `Connected (simulated). ${options.systemName} reports ${10 + Math.floor(rand() * 40)} articulation rules.`,
        );
        ctx.log(result.summary);
        return result;
      } catch (err) {
        return failed(ctx, err);
      }
    },
    dryRun: (ctx) => syncRun({ ...ctx, dryRun: true }, options.systemName),
    run: (ctx) => syncRun(ctx, options.systemName),
  };
}

async function syncRun(ctx: ConnectorContext, systemName: string): Promise<ConnectorResult> {
  const rand = prng(`${ctx.connectorId}:rules`);
  const result = emptyResult();
  try {
    await connectOrFail(ctx, systemName, rand);
    const mismatch = mismatchOrNull(ctx, EXTERNAL);
    if (mismatch) {
      result.ok = false;
      result.summary = `${systemName} has no field "${mismatch}". Fix the field mapping.`;
      result.errors.push({ message: result.summary });
      ctx.log(result.summary);
      return result;
    }
    const rules = sampleExternalRules(ctx.connectorId, ctx.scenario === 'slow' ? 40 : 10);
    ctx.log(`${rules.length} rule(s) pulled from ${systemName} (simulated)`);
    const sourceOfTruth = String(ctx.settings.sourceOfTruth ?? 'manual') as
      'manual' | 'edmo' | 'external';
    const outcome = await ctx.services.syncRules(rules, {
      sourceOfTruth,
      systemName,
      dryRun: ctx.dryRun,
      onRecord: async () => {
        await ctx.checkCancelled();
        await latency(ctx, rand, true);
      },
    });
    result.counts.read = rules.length;
    result.counts.written = outcome.imported + outcome.pushed + outcome.updated;
    result.counts.skipped = outcome.unchanged;
    result.counts.failed = outcome.failed;
    result.errors.push(...outcome.errors);
    for (const r of outcome.records.slice(0, 50)) result.records.push(r);
    ctx.log(
      `${outcome.imported} imported, ${outcome.unchanged} unchanged, ${outcome.conflicts} queued for review, ${outcome.pushed} pushed to ${systemName}, ${outcome.updated} updated in EDMO`,
    );
    const r = finish(ctx, result, 'rule(s)');
    if (outcome.conflicts > 0) r.summary += `, ${outcome.conflicts} in the conflict queue`;
    return r;
  } catch (err) {
    if (err instanceof ConnectorCancelled) {
      err.partial = result;
      throw err;
    }
    return failed(ctx, err);
  }
}
