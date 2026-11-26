import SftpClient from 'ssh2-sftp-client';
import {
  emptyResult,
  field,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorResult,
} from '../types.js';
import { parseCsvObjects, toCsv } from '../../lib/csv.js';

/**
 * Generic SFTP/CSV: the one real connector. Fetches transcript files from a folder on the
 * institution's SFTP server and hands them to the product (the console keeps no copy),
 * imports an articulation-rules CSV into the catalog, and can write EDMO's rules back as CSV.
 */

interface SftpSettings {
  host: string;
  port: number;
  username: string;
  password?: string | null;
  privateKey?: string | null;
  transcriptsPath?: string | null;
  filePattern?: string | null;
  rulesPath?: string | null;
  exportPath?: string | null;
}

function settingsOf(ctx: ConnectorContext): SftpSettings {
  const s = ctx.settings;
  return {
    host: String(s.host ?? ''),
    port: Number(s.port ?? 22),
    username: String(s.username ?? ''),
    password: typeof s.password === 'string' ? s.password : null,
    privateKey: typeof s.privateKey === 'string' ? s.privateKey : null,
    transcriptsPath: typeof s.transcriptsPath === 'string' ? s.transcriptsPath : null,
    filePattern: typeof s.filePattern === 'string' ? s.filePattern : null,
    rulesPath: typeof s.rulesPath === 'string' ? s.rulesPath : null,
    exportPath: typeof s.exportPath === 'string' ? s.exportPath : null,
  };
}

async function connect(ctx: ConnectorContext): Promise<SftpClient> {
  const s = settingsOf(ctx);
  if (!s.password && !s.privateKey)
    throw new Error('Enter a password or a private key before connecting');
  const client = new SftpClient();
  await client.connect({
    host: s.host,
    port: s.port,
    username: s.username,
    password: s.password || undefined,
    privateKey: s.privateKey || undefined,
    readyTimeout: 10_000,
    // The institution's host key is not pinned in the prototype; production should pin it.
    algorithms: undefined,
  });
  return client;
}

function matches(name: string, pattern: string | null | undefined): boolean {
  if (!pattern) return true;
  const p = pattern.trim().toLowerCase();
  if (p.startsWith('*')) return name.toLowerCase().endsWith(p.slice(1));
  return name.toLowerCase().endsWith(p);
}

function describeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(message))
    return `Could not reach the SFTP server (${message})`;
  if (/authentication/i.test(message)) return 'The SFTP server rejected the username or credential';
  if (/Timed out/i.test(message)) return 'The SFTP server did not answer in time';
  return message;
}

export const sftpConnector: ConnectorDefinition = {
  id: 'sftp',
  name: 'Generic SFTP / CSV',
  vendor: 'Any campus system',
  description:
    "Exchange files with the institution's SFTP server: fetch transcript files for processing, import articulation rules from a CSV, and export EDMO's rules as CSV.",
  logo: null,
  simulated: false,
  capabilities: ['fetch_transcripts', 'sync_rules'],
  patterns: ['sftp_file'],
  settingsFields: [
    field({
      key: 'host',
      label: 'Host',
      type: 'text',
      required: true,
      placeholder: 'sftp.university.edu',
    }),
    field({ key: 'port', label: 'Port', type: 'number', required: true, defaultValue: 22 }),
    field({ key: 'username', label: 'Username', type: 'text', required: true }),
    field({
      key: 'password',
      label: 'Password',
      type: 'secret',
      required: false,
      help: 'Leave empty when signing in with a private key.',
    }),
    field({
      key: 'privateKey',
      label: 'Private key (PEM)',
      type: 'secret',
      required: false,
      help: 'Alternative to a password. Paste the whole key.',
    }),
    field({
      key: 'transcriptsPath',
      label: 'Transcripts folder',
      type: 'text',
      required: false,
      defaultValue: '/transcripts',
      help: 'Remote folder EDMO fetches transcript files from. Leave empty to skip transcripts.',
    }),
    field({
      key: 'filePattern',
      label: 'File name ends with',
      type: 'text',
      required: false,
      defaultValue: '.pdf',
    }),
    field({
      key: 'rulesPath',
      label: 'Rules CSV to import',
      type: 'text',
      required: false,
      placeholder: '/rules/equivalencies.csv',
      help: 'A CSV of articulation rules; the columns are mapped in the next step. Leave empty to skip.',
    }),
    field({
      key: 'exportPath',
      label: 'Rules CSV to export',
      type: 'text',
      required: false,
      placeholder: '/rules/edmo-equivalencies.csv',
      help: 'Where EDMO writes its equivalency rules after each run. Leave empty to skip.',
    }),
  ],
  mapping: {
    external: [
      { key: 'sending_institution', label: 'sending_institution', required: true, help: null },
      { key: 'sending_course', label: 'sending_course', required: true, help: null },
      { key: 'sending_title', label: 'sending_title', required: false, help: null },
      { key: 'sending_credits', label: 'sending_credits', required: false, help: null },
      {
        key: 'receiving_courses',
        label: 'receiving_courses',
        required: true,
        help: 'Several codes separated by ;',
      },
      { key: 'receiving_credits', label: 'receiving_credits', required: false, help: null },
      { key: 'min_grade', label: 'min_grade', required: false, help: null },
      { key: 'effective_term', label: 'effective_term', required: false, help: null },
      { key: 'end_term', label: 'end_term', required: false, help: null },
      { key: 'notes', label: 'notes', required: false, help: null },
    ],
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
  },
  scenarios: null,

  async testConnection(ctx) {
    const s = settingsOf(ctx);
    const result = emptyResult();
    let client: SftpClient | null = null;
    try {
      ctx.log(`Connecting to ${s.host}:${s.port} as ${s.username}`);
      client = await connect(ctx);
      ctx.log('Connected');
      const checks: string[] = [];
      for (const [label, path] of [
        ['transcripts folder', s.transcriptsPath],
        ['rules file', s.rulesPath],
      ] as const) {
        if (!path) continue;
        const exists = await client.exists(path);
        if (!exists) {
          result.errors.push({ message: `The ${label} ${path} does not exist on the server` });
        } else checks.push(`${label} ${path} found`);
        ctx.log(exists ? `${label} ${path}: found` : `${label} ${path}: missing`);
      }
      result.ok = result.errors.length === 0;
      result.summary = result.ok
        ? `Connected to ${s.host} as ${s.username}${checks.length ? `; ${checks.join(', ')}` : ''}`
        : `Connected, but ${result.errors.map((e) => e.message).join('; ')}`;
    } catch (err) {
      result.ok = false;
      result.summary = describeError(err);
      result.errors.push({ message: result.summary });
      ctx.log(`Failed: ${result.summary}`);
    } finally {
      await client?.end().catch(() => undefined);
    }
    return result;
  },

  async dryRun(ctx) {
    return runWith({ ...ctx, dryRun: true });
  },

  async run(ctx) {
    return runWith(ctx);
  },
};

async function runWith(ctx: ConnectorContext): Promise<ConnectorResult> {
  const s = settingsOf(ctx);
  const result = emptyResult();
  let client: SftpClient | null = null;
  const fetched = (ctx.state.fetched ?? {}) as Record<string, number>;
  try {
    ctx.log(`Connecting to ${s.host}:${s.port}`);
    client = await connect(ctx);

    if (s.transcriptsPath) {
      const entries = await client.list(s.transcriptsPath);
      const files = entries.filter((e) => e.type === '-' && matches(e.name, s.filePattern));
      ctx.log(`${files.length} transcript file(s) in ${s.transcriptsPath}`);
      for (const f of files) {
        await ctx.checkCancelled();
        result.counts.read++;
        const remote = `${s.transcriptsPath.replace(/\/$/, '')}/${f.name}`;
        if (fetched[f.name] === f.modifyTime) {
          result.counts.skipped++;
          result.records.push({
            kind: 'transcript',
            file: f.name,
            bytes: f.size,
            outcome: 'already fetched',
          });
          continue;
        }
        if (ctx.dryRun) {
          result.records.push({
            kind: 'transcript',
            file: f.name,
            bytes: f.size,
            outcome: 'would fetch and hand to the product',
          });
          continue;
        }
        const bytes = (await client.get(remote)) as Buffer;
        const sent = await ctx.services.sendTranscript({ name: f.name, bytes });
        if (sent.ok) {
          result.counts.written++;
          fetched[f.name] = f.modifyTime;
          result.records.push({
            kind: 'transcript',
            file: f.name,
            bytes: bytes.length,
            outcome: 'handed to the product',
          });
          ctx.log(`Fetched ${f.name} (${bytes.length} bytes) and handed it to the product`);
        } else {
          result.counts.failed++;
          result.errors.push({
            message: sent.error ?? 'The product did not accept the file',
            record: f.name,
          });
          ctx.log(`${f.name}: ${sent.error}`);
        }
      }
    }

    if (s.rulesPath) {
      const csv = ((await client.get(s.rulesPath)) as Buffer).toString('utf8');
      const { headers, rows } = parseCsvObjects(csv);
      ctx.log(`${rows.length} rule row(s) in ${s.rulesPath} (columns: ${headers.join(', ')})`);
      const missing = Object.entries(ctx.mapping)
        .filter(([, external]) => external && !headers.includes(external))
        .map(([edmo, external]) => `${external} (for ${edmo})`);
      if (missing.length) {
        result.errors.push({ message: `The rules CSV has no column ${missing.join(', ')}` });
        result.counts.failed += rows.length;
      } else {
        const mapped = rows.map((r) =>
          Object.fromEntries(
            Object.entries(ctx.mapping)
              .filter(([, ext]) => ext)
              .map(([edmo, ext]) => [edmo, r[ext] ?? '']),
          ),
        );
        result.counts.read += mapped.length;
        if (ctx.dryRun) {
          for (const row of mapped.slice(0, 50))
            result.records.push({ kind: 'rule', ...row, outcome: 'would import' });
        } else {
          const outcome = await ctx.services.importRules(mapped);
          result.counts.written += outcome.created;
          result.counts.skipped += outcome.skipped;
          result.counts.failed += outcome.failed;
          result.errors.push(...outcome.errors);
          for (const row of mapped.slice(0, 50)) result.records.push({ kind: 'rule', ...row });
          ctx.log(
            `Rules: ${outcome.created} imported, ${outcome.skipped} already present, ${outcome.failed} failed`,
          );
        }
      }
    }

    if (s.exportPath) {
      const rules = await ctx.services.exportRules();
      const headers = Object.values(ctx.mapping).filter(Boolean);
      const rows = rules.map((r) =>
        Object.entries(ctx.mapping)
          .filter(([, ext]) => ext)
          .map(([edmo]) => r[edmo] ?? ''),
      );
      const csv = toCsv(headers, rows);
      if (ctx.dryRun) {
        result.records.push({
          kind: 'export',
          file: s.exportPath,
          rows: rules.length,
          outcome: 'would write',
        });
      } else {
        await client.put(Buffer.from(csv, 'utf8'), s.exportPath);
        result.counts.written++;
        ctx.log(`Wrote ${rules.length} rule(s) to ${s.exportPath}`);
      }
    }

    ctx.state.fetched = fetched;
    result.ok = result.counts.failed === 0 && result.errors.length === 0;
    const c = result.counts;
    result.summary = `${ctx.dryRun ? 'Dry run: ' : ''}${c.read} read, ${c.written} ${ctx.dryRun ? 'would be ' : ''}written, ${c.skipped} skipped, ${c.failed} failed`;
  } catch (err) {
    result.ok = false;
    result.summary = describeError(err);
    result.errors.push({ message: result.summary });
    ctx.log(`Failed: ${result.summary}`);
  } finally {
    await client?.end().catch(() => undefined);
  }
  return result;
}
