import {
  emptyResult,
  field,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorResult,
} from '../types.js';
import {
  ConnectorCancelled,
  connectOrFail,
  failed,
  failsInPartial,
  fakeStudentRef,
  finish,
  latency,
  prng,
} from './common.js';

/** Hyland OnBase: transcripts by document type and student id. Simulated. */
export const onbaseConnector: ConnectorDefinition = {
  id: 'onbase',
  name: 'Hyland OnBase',
  vendor: 'Hyland',
  description:
    'Fetch transcript documents from OnBase by document type and student id, by API, by an OnBase Workflow that pushes to an EDMO webhook, or by SFTP.',
  logo: null,
  simulated: true,
  capabilities: ['fetch_transcripts'],
  patterns: ['api', 'sftp_file', 'onprem_agent'],
  settingsFields: [
    field({
      key: 'apiBaseUrl',
      label: 'OnBase API base URL',
      type: 'text',
      required: true,
      patterns: ['api'],
      placeholder: 'https://onbase.university.edu/api',
    }),
    field({ key: 'apiKey', label: 'API key', type: 'secret', required: true, patterns: ['api'] }),
    field({
      key: 'host',
      label: 'SFTP host',
      type: 'text',
      required: true,
      patterns: ['sftp_file'],
    }),
    field({
      key: 'username',
      label: 'SFTP username',
      type: 'text',
      required: true,
      patterns: ['sftp_file'],
    }),
    field({
      key: 'password',
      label: 'SFTP password',
      type: 'secret',
      required: true,
      patterns: ['sftp_file'],
    }),
    field({
      key: 'agentId',
      label: 'Agent id',
      type: 'text',
      required: false,
      patterns: ['onprem_agent'],
      help: 'Shown in the EDMO agent once installed on campus.',
    }),
    field({
      key: 'documentType',
      label: 'Document type',
      type: 'text',
      required: true,
      defaultValue: 'Transcript',
    }),
    field({
      key: 'keywordStudentId',
      label: 'Student id keyword',
      type: 'text',
      required: true,
      defaultValue: 'Student ID',
    }),
    field({
      key: 'batchSize',
      label: 'Documents per run',
      type: 'number',
      required: false,
      defaultValue: 8,
    }),
  ],
  mapping: {
    external: [
      { key: 'DocumentHandle', label: 'DocumentHandle', required: true, help: null },
      { key: 'Student ID', label: 'Student ID', required: true, help: null },
      { key: 'Document Date', label: 'Document Date', required: false, help: null },
      { key: 'Institution', label: 'Institution', required: false, help: null },
    ],
    edmo: [
      { key: 'documentId', label: 'Document id', required: true, help: null },
      {
        key: 'studentRef',
        label: 'Student reference',
        required: true,
        help: 'Hashed before it leaves the connector',
      },
      { key: 'documentDate', label: 'Document date', required: false, help: null },
      { key: 'sendingInstitution', label: 'Sending institution', required: false, help: null },
    ],
    defaults: {
      documentId: 'DocumentHandle',
      studentRef: 'Student ID',
      documentDate: 'Document Date',
      sendingInstitution: 'Institution',
    },
  },
  scenarios: [
    { value: 'success', label: 'Success' },
    { value: 'bad_credentials', label: 'Bad credentials' },
    { value: 'timeout', label: 'Timeout' },
    { value: 'partial_failure', label: 'Partial failure' },
    { value: 'slow', label: 'Slow (for the kill switch)' },
  ],

  async testConnection(ctx) {
    const rand = prng(ctx.connectorId);
    try {
      ctx.log(`Connecting to OnBase (${ctx.pattern}) in ${ctx.environment} (simulated)`);
      await connectOrFail(ctx, 'OnBase', rand);
      const result = emptyResult(
        `Connected (simulated). Document type "${ctx.settings.documentType}" found with ${12 + Math.floor(rand() * 30)} new documents.`,
      );
      ctx.log(result.summary);
      return result;
    } catch (err) {
      return failed(ctx, err);
    }
  },
  dryRun: (ctx) => fetchDocuments({ ...ctx, dryRun: true }),
  run: (ctx) => fetchDocuments(ctx),
};

async function fetchDocuments(ctx: ConnectorContext): Promise<ConnectorResult> {
  const rand = prng(`${ctx.connectorId}:run`);
  const result = emptyResult();
  try {
    await connectOrFail(ctx, 'OnBase', rand);
    const n = ctx.scenario === 'slow' ? 40 : Number(ctx.settings.batchSize ?? 8);
    ctx.log(`${n} ${ctx.settings.documentType} document(s) waiting (simulated)`);
    for (let i = 0; i < n; i++) {
      await ctx.checkCancelled();
      await latency(ctx, rand, true);
      result.counts.read++;
      const doc = {
        documentId: `OB-${100_000 + Math.floor(rand() * 900_000)}`,
        studentRef: fakeStudentRef(rand),
        pages: 1 + Math.floor(rand() * 4),
      };
      if (failsInPartial(ctx, i)) {
        result.counts.failed++;
        result.errors.push({
          message: 'Document is checked out in OnBase and cannot be exported',
          record: doc.documentId,
        });
        continue;
      }
      if (ctx.dryRun) {
        result.records.push({ ...doc, outcome: 'would fetch and hand to the product' });
        continue;
      }
      const bytes = Buffer.from(
        `%PDF-1.4\n% simulated OnBase transcript ${doc.documentId} (${doc.pages} pages, no real data)\n`,
      );
      const sent = await ctx.services.sendTranscript({ name: `${doc.documentId}.pdf`, bytes });
      if (sent.ok) {
        result.counts.written++;
        result.records.push({ ...doc, outcome: 'handed to the product' });
      } else {
        result.counts.failed++;
        result.errors.push({
          message: sent.error ?? 'The product did not accept the document',
          record: doc.documentId,
        });
      }
    }
    return finish(ctx, result, 'document(s)');
  } catch (err) {
    if (err instanceof ConnectorCancelled) {
      err.partial = result;
      throw err;
    }
    return failed(ctx, err);
  }
}
