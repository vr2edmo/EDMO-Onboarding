import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { ConnectorModel } from '../models/Connector.js';
import { ConnectorRunModel } from '../models/ConnectorRun.js';
import { Product } from '../models/Product.js';
import { RecordModel } from '../models/Record.js';
import { SecretModel } from '../secrets/SecretStore.js';
import { redactSecrets } from '../lib/redact.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import { startMailCatcher } from '../test/mail.js';
import { seedProducts } from '../test/phase1.js';
import { startSftpServer, type MemoryFs } from '../test/sftpServer.js';

const app = createApp();
const PASSWORD = 'TopSecretSftpPw!9';
const fs: MemoryFs = { files: new Map(), dirs: new Set(['/', '/transcripts', '/rules']) };
let sftp: Awaited<ReturnType<typeof startSftpServer>>;
let catcher: Awaited<ReturnType<typeof startMailCatcher>>;
let intake: http.Server;
let intakeUrl: string;
const received: { filename: string; bytes: number }[] = [];
let alphaId: string;
let betaId: string;
let clientCookie: string;
let betaCookie: string;

const RULES_CSV = [
  'sending_institution,sending_course,sending_title,sending_credits,receiving_courses,receiving_credits,min_grade,effective_term,end_term,notes',
  'Riverbend CC,ENGL 101,Composition I,3,ENGL 1301,3,C,Fall 2026,,',
  'Riverbend CC,MATH 110,College Algebra,3,MATH 1314,3,C,Fall 2026,,Articulated 2026',
  'Riverbend CC,HIST 101,US History I,3,HIST 1301;HIST 1302,6,C,Fall 2026,,',
].join('\r\n');

beforeAll(async () => {
  sftp = await startSftpServer({ username: 'edmo', password: PASSWORD, fs });
  catcher = await startMailCatcher();
  intake = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({
        filename: decodeURIComponent(String(req.headers['x-edmo-filename'])),
        bytes: Buffer.concat(chunks).length,
      });
      res.writeHead(202).end('{}');
    });
  });
  await new Promise<void>((resolve) => intake.listen(0, '127.0.0.1', resolve));
  intakeUrl = `http://127.0.0.1:${(intake.address() as { port: number }).port}/intake/tce`;
});
afterAll(async () => {
  await sftp.close();
  await catcher.close();
  await new Promise<void>((resolve) => intake.close(() => resolve()));
});

beforeEach(async () => {
  fs.files.clear();
  fs.files.set('/transcripts/smith-jane.pdf', Buffer.from('%PDF-1.4 transcript one'));
  fs.files.set('/transcripts/lee-sam.pdf', Buffer.from('%PDF-1.4 transcript two'));
  fs.files.set('/transcripts/readme.txt', Buffer.from('not a transcript'));
  fs.files.set('/rules/equivalencies.csv', Buffer.from(RULES_CSV));
  received.length = 0;
  catcher.mails.length = 0;
  const alpha = await makeInstitution('Alpha University');
  const beta = await makeInstitution('Beta College');
  alphaId = alpha._id.toString();
  betaId = beta._id.toString();
  await makeUser('alpha@example.edu', 'client_admin', alpha._id);
  await makeUser('beta@example.edu', 'client_admin', beta._id);
  clientCookie = await login(app, 'alpha@example.edu');
  betaCookie = await login(app, 'beta@example.edu');
  const products = await seedProducts();
  await Product.updateOne(
    { _id: products.get('tce')!._id },
    { $set: { intakeUrl, webhookSecret: 'tce-secret' } },
  );
});

const base = () => `/api/institutions/${alphaId}/connectors`;

/** Walks the wizard up to the test step. */
async function setUpSftp(cookie = clientCookie, extraSettings: Record<string, unknown> = {}) {
  const created = await request(app)
    .post(base())
    .set('Cookie', cookie)
    .send({ definitionId: 'sftp', name: 'Campus SFTP' });
  expect(created.status).toBe(201);
  const id = created.body.connector.id as string;
  expect(created.body.connector).toMatchObject({
    environment: 'sandbox',
    pattern: 'sftp_file',
    setupStep: 'environment',
    status: 'not_configured',
  });
  const settings = await request(app)
    .patch(`${base()}/${id}`)
    .set('Cookie', cookie)
    .send({
      environment: 'sandbox',
      pattern: 'sftp_file',
      settings: {
        host: '127.0.0.1',
        port: sftp.port,
        username: 'edmo',
        password: PASSWORD,
        transcriptsPath: '/transcripts',
        filePattern: '.pdf',
        rulesPath: '/rules/equivalencies.csv',
        exportPath: '/rules/edmo-export.csv',
        ...extraSettings,
      },
    });
  expect(settings.status).toBe(200);
  return { id, connector: settings.body.connector };
}

describe('connector framework and the SFTP connector', () => {
  it('fetches transcript files from the SFTP server, hands them to the product, and imports the rules CSV', async () => {
    const { id, connector } = await setUpSftp();
    expect(connector.setupStep).toBe('test');

    const test = await request(app).post(`${base()}/${id}/test`).set('Cookie', clientCookie);
    expect(test.status).toBe(200);
    expect(test.body.run.status).toBe('succeeded');
    expect(test.body.run.summary).toContain('Connected to 127.0.0.1 as edmo');
    expect(test.body.connector.lastTest.ok).toBe(true);
    expect(test.body.connector.setupStep).toBe('mapping');

    // Mapping (defaults pre-filled) and schedule, then finish.
    const mapping = await request(app)
      .patch(`${base()}/${id}`)
      .set('Cookie', clientCookie)
      .send({ mapping: connector.mapping });
    expect(mapping.status).toBe(200);
    const schedule = await request(app)
      .patch(`${base()}/${id}`)
      .set('Cookie', clientCookie)
      .send({ schedule: 'daily' });
    expect(schedule.body.connector.setupStep).toBe('review');
    const done = await request(app).post(`${base()}/${id}/complete`).set('Cookie', clientCookie);
    expect(done.status).toBe(200);
    expect(done.body.connector).toMatchObject({
      setupStep: 'done',
      configured: true,
      status: 'healthy',
    });
    expect(done.body.connector.nextRunAt).toBeTruthy();

    // A dry run reads and reports, writes nothing anywhere.
    const dry = await request(app)
      .post(`${base()}/${id}/run`)
      .set('Cookie', clientCookie)
      .send({ kind: 'dry_run' });
    expect(dry.status).toBe(200);
    expect(dry.body.run.kind).toBe('dry_run');
    expect(dry.body.run.counts).toMatchObject({ read: 5, written: 0 });
    expect(received).toHaveLength(0);
    expect(await RecordModel.countDocuments({ bucket: 'equivalency' })).toBe(0);

    const run = await request(app)
      .post(`${base()}/${id}/run`)
      .set('Cookie', clientCookie)
      .send({ kind: 'run' });
    expect(run.status).toBe(200);
    expect(run.body.run.status).toBe('succeeded');
    // 2 PDFs (readme.txt filtered out) + 3 rules read; 2 files + 3 rules + 1 export written.
    expect(run.body.run.counts).toMatchObject({ read: 5, written: 6, skipped: 0, failed: 0 });
    expect(received.map((r) => r.filename).sort()).toEqual(['lee-sam.pdf', 'smith-jane.pdf']);
    expect(received[0]!.bytes).toBeGreaterThan(0);
    const rules = await RecordModel.find({ institutionId: alphaId, bucket: 'equivalency' }).sort({
      key: 1,
    });
    expect(rules).toHaveLength(3);
    expect(rules.every((r) => r.origin === 'imported')).toBe(true);
    const hist = rules.find((r) => r.key.includes('HIST'))!;
    expect(hist.fields.get('receivingCourseCodes')?.value).toEqual(['HIST 1301', 'HIST 1302']);
    expect(fs.files.get('/rules/edmo-export.csv')?.toString('utf8')).toContain(
      'Riverbend CC,ENGL 101',
    );

    // The next run skips the files it already fetched and the rules already present.
    const again = await request(app)
      .post(`${base()}/${id}/run`)
      .set('Cookie', clientCookie)
      .send({ kind: 'run' });
    expect(again.body.run.counts).toMatchObject({ read: 5, written: 1, skipped: 5, failed: 0 });
    expect(received).toHaveLength(2);

    const runs = await request(app).get(`${base()}/${id}/runs`).set('Cookie', clientCookie);
    expect(runs.body.items.map((r: { kind: string }) => r.kind)).toEqual([
      'run',
      'run',
      'dry_run',
      'test',
    ]);
    const detail = await request(app)
      .get(`${base()}/${id}/runs/${runs.body.items[0].id}`)
      .set('Cookie', clientCookie);
    expect(detail.body.run.log.length).toBeGreaterThan(2);
    expect(await AuditLog.countDocuments({ action: 'connector_run' })).toBe(4);
  });

  it('never returns, stores in clear, or logs a secret after it is saved', async () => {
    const { id, connector } = await setUpSftp();
    expect(JSON.stringify(connector)).not.toContain(PASSWORD);
    expect(connector.secrets.password).toMatchObject({ set: true, rotationDue: false });
    expect(connector.secrets.password.setAt).toBeTruthy();
    expect(connector.settings.password).toBeUndefined();

    const fetched = await request(app).get(`${base()}/${id}`).set('Cookie', clientCookie);
    expect(JSON.stringify(fetched.body)).not.toContain(PASSWORD);
    const list = await request(app).get(base()).set('Cookie', clientCookie);
    expect(JSON.stringify(list.body)).not.toContain(PASSWORD);

    // At rest: the connector document has no secret and the secrets collection is ciphertext.
    const raw = await ConnectorModel.collection.findOne({
      _id: new (await import('mongoose')).Types.ObjectId(id),
    });
    expect(JSON.stringify(raw)).not.toContain(PASSWORD);
    const stored = await SecretModel.find({ _id: new RegExp(`^connector:${id}:`) });
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored.map((s) => s.toObject()))).not.toContain(PASSWORD);

    // A run that mentions the secret in a log line or error still never exposes it.
    await request(app).post(`${base()}/${id}/test`).set('Cookie', clientCookie);
    const runs = await ConnectorRunModel.find({ connectorId: id });
    expect(JSON.stringify(runs.map((r) => r.toObject()))).not.toContain(PASSWORD);
    expect(JSON.stringify(await AuditLog.find({}).lean())).not.toContain(PASSWORD);
    expect(redactSecrets(`login failed for edmo with ${PASSWORD} at host`, [PASSWORD])).toBe(
      'login failed for edmo with [redacted] at host',
    );

    // Re-saving settings without the secret keeps it; clearing it sends setup back to settings.
    const keep = await request(app)
      .patch(`${base()}/${id}`)
      .set('Cookie', clientCookie)
      .send({ settings: { host: '127.0.0.1', port: sftp.port, username: 'edmo', password: '' } });
    expect(keep.body.connector.secrets.password.set).toBe(true);
    const cleared = await request(app)
      .delete(`${base()}/${id}/secrets/password`)
      .set('Cookie', clientCookie);
    expect(cleared.body.connector.secrets.password.set).toBe(false);
    expect(cleared.body.connector.setupStep).toBe('settings');
    const noSecret = await request(app).post(`${base()}/${id}/test`).set('Cookie', clientCookie);
    expect(noSecret.status).toBe(200);
    expect(noSecret.body.run.status).toBe('failed');
    expect(noSecret.body.run.summary).toContain('Enter a password or a private key');
  });

  it('reports a bad credential and a missing folder in plain language', async () => {
    const { id } = await setUpSftp(clientCookie, { password: 'wrong-password-1' });
    const test = await request(app).post(`${base()}/${id}/test`).set('Cookie', clientCookie);
    expect(test.body.run.status).toBe('failed');
    expect(test.body.run.summary).toMatch(/rejected the username or credential/);
    const { id: id2 } = await setUpSftp(clientCookie, { transcriptsPath: '/nowhere' });
    const test2 = await request(app).post(`${base()}/${id2}/test`).set('Cookie', clientCookie);
    expect(test2.body.run.status).toBe('failed');
    expect(test2.body.run.summary).toContain('/nowhere does not exist');
  });

  it('a delegate invited from the wizard can configure only that connector', async () => {
    const { id } = await setUpSftp();
    const other = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ definitionId: 'sftp', name: 'Other SFTP' });
    const otherId = other.body.connector.id as string;

    const invite = await request(app)
      .post(`${base()}/${id}/invite`)
      .set('Cookie', clientCookie)
      .send({ email: 'it@example.edu', name: 'IT Staff' });
    expect(invite.status).toBe(201);
    expect(invite.body.connector.assignedTo).toMatchObject({ email: 'it@example.edu' });
    const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(catcher.mails[0]!.text)![1]!;
    const accept = await request(app)
      .post('/api/invites/accept')
      .send({ token, password: 'Delegate-pass-2026' });
    expect(accept.status).toBe(200);
    expect(accept.body.user.grants).toEqual([
      { permission: 'connectors.manage', resourceType: 'connector', resourceId: id },
    ]);
    const it_ = await login(app, 'it@example.edu', 'Delegate-pass-2026');

    // Sees and configures the assigned connector only.
    const list = await request(app).get(base()).set('Cookie', it_);
    expect(list.body.items.map((c: { id: string }) => c.id)).toEqual([id]);
    expect((await request(app).get(`${base()}/${id}`).set('Cookie', it_)).status).toBe(200);
    expect(
      (await request(app).patch(`${base()}/${id}`).set('Cookie', it_).send({ schedule: 'hourly' }))
        .status,
    ).toBe(200);
    expect((await request(app).post(`${base()}/${id}/test`).set('Cookie', it_)).status).toBe(200);
    expect((await request(app).get(`${base()}/${otherId}`).set('Cookie', it_)).status).toBe(403);
    expect(
      (
        await request(app)
          .patch(`${base()}/${otherId}`)
          .set('Cookie', it_)
          .send({ schedule: 'hourly' })
      ).status,
    ).toBe(403);
    expect(
      (await request(app).post(base()).set('Cookie', it_).send({ definitionId: 'sftp' })).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`${base()}/${id}/invite`)
          .set('Cookie', it_)
          .send({ email: 'x@example.edu', name: 'X' })
      ).status,
    ).toBe(403);
    // Nothing else in the institution.
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/records/counts`).set('Cookie', it_))
        .status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/team/delegates`).set('Cookie', it_))
        .status,
    ).toBe(403);
    // Only one person can be assigned.
    expect(
      (
        await request(app)
          .post(`${base()}/${id}/invite`)
          .set('Cookie', clientCookie)
          .send({ email: 'y@example.edu', name: 'Y' })
      ).status,
    ).toBe(409);
  });

  it('is tenant-isolated and lists definitions', async () => {
    const { id } = await setUpSftp();
    expect((await request(app).get(`${base()}/${id}`).set('Cookie', betaCookie)).status).toBe(403);
    expect(
      (await request(app).get(`/api/institutions/${betaId}/connectors`).set('Cookie', betaCookie))
        .body.items,
    ).toEqual([]);
    const defs = await request(app).get(`${base()}/definitions`).set('Cookie', clientCookie);
    expect(
      defs.body.items.map((d: { id: string; simulated: boolean }) => [d.id, d.simulated]),
    ).toEqual([
      ['onbase', true],
      ['anthology', true],
      ['banner', true],
      ['tes', true],
      ['sftp', false],
    ]);
    const sftpDef = defs.body.items.find((d: { id: string }) => d.id === 'sftp');
    expect(sftpDef.settingsFields.find((f: { key: string }) => f.key === 'password').type).toBe(
      'secret',
    );
  });
});
