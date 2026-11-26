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
  connectOrFail,
  failed,
  failsInPartial,
  fakeStudentRef,
  finish,
  latency,
  mismatchOrNull,
  prng,
} from './common.js';

const EXTERNAL = [
  'StudentId',
  'TransferCourseCode',
  'EquivalentCourseCode',
  'CreditsAwarded',
  'TransferGrade',
  'EvaluationDate',
  'EvaluatorId',
];

/** Anthology Student: writes transfer credit records. Simulated; a write connector. */
export const anthologyConnector: ConnectorDefinition = {
  id: 'anthology',
  name: 'Anthology Student',
  vendor: 'Anthology',
  description:
    "Write EDMO's evaluation results into Anthology Student as transfer credit records, through its API.",
  logo: null,
  simulated: true,
  capabilities: ['write_results'],
  patterns: ['api'],
  settingsFields: [
    field({
      key: 'tenantUrl',
      label: 'Tenant URL',
      type: 'text',
      required: true,
      placeholder: 'https://university.anthology.com',
    }),
    field({ key: 'clientId', label: 'Client id', type: 'text', required: true }),
    field({ key: 'clientSecret', label: 'Client secret', type: 'secret', required: true }),
    field({
      key: 'termCode',
      label: 'Term code',
      type: 'text',
      required: true,
      defaultValue: '2026FA',
      help: 'The term the transfer credit records are posted to.',
    }),
  ],
  mapping: {
    external: EXTERNAL.map((key) => ({
      key,
      label: key,
      required: [
        'StudentId',
        'TransferCourseCode',
        'EquivalentCourseCode',
        'CreditsAwarded',
      ].includes(key),
      help: null,
    })),
    edmo: [
      { key: 'studentRef', label: 'Student reference', required: true, help: null },
      { key: 'transferCourse', label: 'Transfer course', required: true, help: null },
      { key: 'equivalentCourse', label: 'Equivalent course', required: true, help: null },
      { key: 'creditsAwarded', label: 'Credits awarded', required: true, help: null },
      { key: 'grade', label: 'Grade', required: false, help: null },
      { key: 'evaluatedAt', label: 'Evaluation date', required: false, help: null },
    ],
    defaults: {
      studentRef: 'StudentId',
      transferCourse: 'TransferCourseCode',
      equivalentCourse: 'EquivalentCourseCode',
      creditsAwarded: 'CreditsAwarded',
      grade: 'TransferGrade',
      evaluatedAt: 'EvaluationDate',
    },
  },
  scenarios: [
    { value: 'success', label: 'Success' },
    { value: 'bad_credentials', label: 'Bad credentials' },
    { value: 'timeout', label: 'Timeout' },
    { value: 'field_mismatch', label: 'Field mismatch' },
    { value: 'partial_failure', label: 'Partial failure' },
    { value: 'slow', label: 'Slow (for the kill switch)' },
  ],

  async testConnection(ctx) {
    const rand = prng(ctx.connectorId);
    try {
      ctx.log(`Requesting an OAuth token from ${ctx.settings.tenantUrl} (simulated)`);
      await connectOrFail(ctx, 'Anthology Student', rand);
      const result = emptyResult(
        `Connected (simulated). Term ${ctx.settings.termCode} is open for transfer credit posting.`,
      );
      ctx.log(result.summary);
      return result;
    } catch (err) {
      return failed(ctx, err);
    }
  },
  dryRun: (ctx) => writeResults({ ...ctx, dryRun: true }),
  run: (ctx) => writeResults(ctx),
};

async function writeResults(ctx: ConnectorContext): Promise<ConnectorResult> {
  const rand = prng(`${ctx.connectorId}:results`);
  const result = emptyResult();
  try {
    await connectOrFail(ctx, 'Anthology Student', rand);
    const mismatch = mismatchOrNull(ctx, EXTERNAL);
    if (mismatch) {
      result.ok = false;
      result.summary = `Anthology Student has no field "${mismatch}". Fix the field mapping.`;
      result.errors.push({ message: result.summary });
      ctx.log(result.summary);
      return result;
    }
    const n = ctx.scenario === 'slow' ? 40 : 12;
    ctx.log(`${n} evaluation result(s) ready to post to term ${ctx.settings.termCode} (simulated)`);
    for (let i = 0; i < n; i++) {
      await ctx.checkCancelled();
      await latency(ctx, rand, true);
      result.counts.read++;
      const k = Math.floor(rand() * COURSE_POOL.length);
      const rec = {
        studentRef: fakeStudentRef(rand),
        transferCourse: COURSE_POOL[k],
        equivalentCourse: RECEIVING_POOL[k],
        creditsAwarded: 3,
        grade: ['A', 'B', 'B', 'C'][Math.floor(rand() * 4)],
        evaluatedAt: new Date(Date.now() - Math.floor(rand() * 7) * 86_400_000)
          .toISOString()
          .slice(0, 10),
      };
      const external = Object.fromEntries(
        Object.entries(ctx.mapping)
          .filter(([, ext]) => ext)
          .map(([edmo, ext]) => [ext, (rec as Record<string, unknown>)[edmo]]),
      );
      if (failsInPartial(ctx, i)) {
        result.counts.failed++;
        result.errors.push({
          message: `Anthology rejected the record: student ${rec.studentRef} has no active program in ${ctx.settings.termCode}`,
          record: rec.studentRef,
        });
        continue;
      }
      if (ctx.dryRun) {
        result.records.push({ ...external, outcome: 'would write' });
      } else {
        result.counts.written++;
        result.records.push({ ...external, outcome: 'written' });
      }
    }
    return finish(ctx, result, 'result(s)');
  } catch (err) {
    if (err instanceof ConnectorCancelled) {
      err.partial = result;
      throw err;
    }
    return failed(ctx, err);
  }
}
