import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { ConnectorRunModel } from '../models/ConnectorRun.js';
import { RecordModel } from '../models/Record.js';
import { Source } from '../models/Source.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';

/**
 * Phase 5: the simulated OnBase, Anthology, Banner and TES connectors, their scenarios, the
 * go-live guardrails (dry run, four-eyes approval, back to dry run on a mapping change), the
 * kill switch, and the two-way rule sync with its conflict queue.
 */

const app = createApp();
let alphaId: string;
let adminCookie: string; // client admin: configures connectors and may approve
let secondCookie: string; // a second client admin: the other pair of eyes

beforeEach(async () => {
  const alpha = await makeInstitution('Alpha University');
  alphaId = alpha._id.toString();
  await makeUser('alpha@example.edu', 'client_admin', alpha._id);
  await makeUser('second@example.edu', 'client_admin', alpha._id);
  adminCookie = await login(app, 'alpha@example.edu');
  secondCookie = await login(app, 'second@example.edu');
});

const base = () => `/api/institutions/${alphaId}/connectors`;

async function create(definitionId: string, name: string, cookie = adminCookie) {
  const res = await request(app).post(base()).set('Cookie', cookie).send({ definitionId, name });
  expect(res.status).toBe(201);
  return res.body.connector.id as string;
}

async function patch(id: string, body: Record<string, unknown>, cookie = adminCookie) {
  const res = await request(app).patch(`${base()}/${id}`).set('Cookie', cookie).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.connector;
}

async function test(id: string, cookie = adminCookie) {
  const res = await request(app).post(`${base()}/${id}/test`).set('Cookie', cookie);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** After a settings or mapping change: prove the connection again and finish the wizard. */
async function retest(id: string, cookie = adminCookie) {
  await test(id, cookie);
  const done = await request(app).post(`${base()}/${id}/complete`).set('Cookie', cookie);
  expect(done.status, JSON.stringify(done.body)).toBe(200);
}

async function run(id: string, kind: 'dry_run' | 'run', cookie = adminCookie) {
  return request(app).post(`${base()}/${id}/run`).set('Cookie', cookie).send({ kind });
}

/** Sets an Anthology connector up to the end of the wizard in the given environment. */
async function setUpAnthology(environment: 'sandbox' | 'production', cookie = adminCookie) {
  const id = await create('anthology', 'SIS results', cookie);
  await patch(
    id,
    {
      environment,
      pattern: 'api',
      settings: {
        tenantUrl: 'https://alpha.anthology.com',
        clientId: 'edmo',
        clientSecret: 'anth-secret-1',
        termCode: '2026FA',
      },
    },
    cookie,
  );
  await test(id, cookie);
  const done = await request(app).post(`${base()}/${id}/complete`).set('Cookie', cookie);
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return id;
}

async function setUpBanner(sourceOfTruth: 'manual' | 'edmo' | 'external') {
  const id = await create('banner', 'Banner rules');
  await patch(id, {
    environment: 'sandbox',
    pattern: 'api',
    settings: {
      ethosBaseUrl: 'https://integrate.elluciancloud.com',
      apiKey: 'ethos-key-1',
      institutionCode: '003594',
      sourceOfTruth,
    },
  });
  await test(id);
  const done = await request(app).post(`${base()}/${id}/complete`).set('Cookie', adminCookie);
  expect(done.status).toBe(200);
  return id;
}

describe('simulated connectors', () => {
  it('offers OnBase, Anthology, Banner and TES, each marked simulated with scenarios', async () => {
    const res = await request(app).get(`${base()}/definitions`).set('Cookie', adminCookie);
    expect(res.status).toBe(200);
    const byId = new Map(res.body.items.map((d: { id: string }) => [d.id, d]));
    for (const id of ['onbase', 'anthology', 'banner', 'tes']) {
      const def = byId.get(id) as { simulated: boolean; scenarios: unknown[] | null };
      expect(def, id).toBeTruthy();
      expect(def.simulated).toBe(true);
      expect(def.scenarios?.length).toBeGreaterThan(2);
    }
    expect((byId.get('sftp') as { simulated: boolean }).simulated).toBe(false);

    // The badge carries through to a created connector and the list.
    const id = await create('onbase', 'Imaging');
    const list = await request(app).get(base()).set('Cookie', adminCookie);
    expect(list.body.items.find((c: { id: string }) => c.id === id).definition.simulated).toBe(
      true,
    );
    const one = await request(app).get(`${base()}/${id}`).set('Cookie', adminCookie);
    expect(one.body.connector.definition).toMatchObject({ simulated: true, name: 'Hyland OnBase' });
  });

  it('plays the scenarios: bad credentials, timeout, field mismatch, partial failure', async () => {
    const id = await create('onbase', 'Imaging');
    await patch(id, {
      environment: 'sandbox',
      pattern: 'api',
      settings: {
        apiBaseUrl: 'https://onbase.alpha.edu/api',
        apiKey: 'ob-key',
        documentType: 'Transcript',
        keywordStudentId: 'Student ID',
        batchSize: 6,
      },
    });
    await patch(id, { scenario: 'bad_credentials' });
    let r = await test(id);
    expect(r.run.status).toBe('failed');
    expect(r.run.summary).toMatch(/credentials/i);
    expect(JSON.stringify(r)).not.toContain('ob-key');

    await patch(id, { scenario: 'timeout' });
    r = await test(id);
    expect(r.run.summary).toMatch(/timeout/i);

    await patch(id, { scenario: 'success' });
    r = await test(id);
    expect(r.run.status).toBe('succeeded');
    expect(r.connector.setupStep).toBe('mapping');

    await patch(id, { scenario: 'partial_failure' });
    const dry = await run(id, 'dry_run');
    expect(dry.status).toBe(200);
    expect(dry.body.run.status).toBe('partial');
    expect(dry.body.run.counts.read).toBe(6);
    expect(dry.body.run.counts.failed).toBeGreaterThan(0);
    expect(
      dry.body.run.records.some((x: { outcome: string }) => /would fetch/.test(x.outcome)),
    ).toBe(true);

    // A mapped field the system does not have, on a connector that maps.
    const anth = await setUpAnthology('sandbox');
    await patch(anth, {
      scenario: 'field_mismatch',
      mapping: {
        studentRef: 'StudentId',
        transferCourse: 'TransferCourseCode',
        equivalentCourse: 'EquivalentCourseCode',
        creditsAwarded: 'CreditHours',
      },
    });
    await test(anth);
    const mm = await run(anth, 'dry_run');
    expect(mm.body.run.status).toBe('failed');
    expect(mm.body.run.summary).toMatch(/no field "CreditHours"/);
  });

  it('a write connector cannot go live without a dry run and an approval by another person', async () => {
    const id = await setUpAnthology('production');
    const before = await request(app).get(`${base()}/${id}`).set('Cookie', adminCookie);
    expect(before.body.connector.goLive).toMatchObject({
      dryRun: null,
      approvedBy: null,
      live: false,
      eligibleApprovers: 2,
    });
    expect(before.body.connector.goLive.configuredBy.id).toBeTruthy();

    // No dry run yet: no approval, no production run.
    let res = await run(id, 'run');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('go_live_required');
    res = await request(app).post(`${base()}/${id}/approve`).set('Cookie', secondCookie);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('dry_run_required');

    const dry = await run(id, 'dry_run');
    expect(dry.status).toBe(200);
    expect(dry.body.run.status).toBe('succeeded');
    expect(dry.body.run.counts.written).toBe(0);
    expect(dry.body.connector.goLive.dryRun.runId).toBe(dry.body.run.id);

    // Still not live: the four-eyes rule refuses the person who configured it.
    res = await run(id, 'run');
    expect(res.status).toBe(409);
    res = await request(app).post(`${base()}/${id}/approve`).set('Cookie', adminCookie);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('four_eyes');

    res = await request(app).post(`${base()}/${id}/approve`).set('Cookie', secondCookie);
    expect(res.status).toBe(200);
    expect(res.body.connector.goLive).toMatchObject({
      live: true,
      approvedBy: { name: expect.any(String) },
    });
    expect(await AuditLog.countDocuments({ action: 'connector_approve', 'target.id': id })).toBe(1);

    res = await run(id, 'run');
    expect(res.status).toBe(200);
    expect(res.body.run.status).toBe('succeeded');
    expect(res.body.run.counts.written).toBe(12);

    // Changing the mapping sends it back to the dry run.
    const changed = await patch(id, {
      mapping: {
        studentRef: 'StudentId',
        transferCourse: 'TransferCourseCode',
        equivalentCourse: 'EquivalentCourseCode',
        creditsAwarded: 'CreditsAwarded',
        grade: 'TransferGrade',
      },
    });
    expect(changed.goLive).toMatchObject({ live: false, dryRun: null, approvedBy: null });
    expect(changed.setupStep).toBe('test');
    await retest(id);
    res = await run(id, 'run');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('go_live_required');
  });

  it('with a single eligible approver the configurer may approve, and sandbox runs need no approval', async () => {
    const beta = await makeInstitution('Beta College');
    await makeUser('beta@example.edu', 'client_admin', beta._id);
    const cookie = await login(app, 'beta@example.edu');
    alphaId = beta._id.toString();
    const id = await setUpAnthology('production', cookie);
    await run(id, 'dry_run', cookie);
    const res = await request(app).post(`${base()}/${id}/approve`).set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.connector.goLive.live).toBe(true);

    const sandbox = await setUpAnthology('sandbox', cookie);
    const r = await run(sandbox, 'run', cookie);
    expect(r.status).toBe(200);
    expect(r.body.connector.goLive.sandboxTested).toBe(true);
  });

  it('the kill switch stops a running sync', async () => {
    const id = await setUpAnthology('sandbox');
    await patch(id, { scenario: 'slow' });
    const running = run(id, 'run');
    // Wait for the run to be under way, then pause the connector.
    for (let i = 0; i < 50; i++) {
      if (await ConnectorRunModel.exists({ connectorId: id, kind: 'run', status: 'running' }))
        break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 1200));
    const paused = await patch(id, { enabled: false });
    expect(paused.status).toBe('paused');
    const res = await running;
    expect(res.status).toBe(200);
    expect(res.body.run.status).toBe('cancelled');
    expect(res.body.run.summary).toMatch(/kill switch/i);
    expect(res.body.run.counts.read).toBeLessThan(40);
    expect(await AuditLog.countDocuments({ action: 'connector_cancel', 'target.id': id })).toBe(1);
    // Resuming clears the request: the next run completes.
    await patch(id, { enabled: true, scenario: 'success' });
    const again = await run(id, 'run');
    expect(again.body.run.status).toBe('succeeded');
  }, 30_000);

  it('a Banner rule that differs from EDMO lands in the conflict queue and nothing is overwritten', async () => {
    // EDMO already has Riverbend CC ENGL 101 -> ENGL 1301; Banner (simulated) says ENGL 1302.
    const rec = await request(app)
      .post(`/api/institutions/${alphaId}/records`)
      .set('Cookie', adminCookie)
      .send({
        bucket: 'equivalency',
        values: {
          sendingInstitution: 'Riverbend CC',
          sendingCourseCode: 'ENGL 101',
          receivingCourseCodes: ['ENGL 1301'],
          sendingCredits: 3,
        },
      });
    expect(rec.status).toBe(201);
    const recordId = rec.body.record.id as string;

    const id = await setUpBanner('manual');
    const r = await run(id, 'run');
    expect(r.status).toBe(200);
    expect(r.body.run.summary).toMatch(/1 in the conflict queue/);
    expect(r.body.run.counts.written).toBe(9); // the other nine rules were new and imported
    expect(
      await RecordModel.countDocuments({
        institutionId: alphaId,
        bucket: 'equivalency',
        origin: 'imported',
      }),
    ).toBe(9);

    const queue = await request(app).get(`${base()}/conflicts`).set('Cookie', adminCookie);
    expect(queue.status).toBe(200);
    expect(queue.body.items).toHaveLength(1);
    expect(queue.body.items[0]).toMatchObject({
      recordId,
      field: 'receivingCourseCodes',
      edmoValue: ['ENGL 1301'],
      externalValue: ['ENGL 1302'],
      connectorId: id,
      connectorName: 'Banner rules',
      simulated: true,
    });
    const untouched = await RecordModel.findById(recordId);
    expect(untouched!.fields.get('receivingCourseCodes')!.value).toEqual(['ENGL 1301']);
    expect(untouched!.rollup.hasConflict).toBe(true);
    // The connector's source stands for Banner in the record's conflict UI, but is not a catalog source.
    const src = await Source.findOne({ institutionId: alphaId, type: 'connector' });
    expect(src?.filename).toBe('Banner rules');

    // Running again does not duplicate the conflict.
    await run(id, 'run');
    const again = await request(app).get(`${base()}/conflicts`).set('Cookie', adminCookie);
    expect(again.body.items).toHaveLength(1);

    // Resolving it in Review (pick Banner's value) clears the queue.
    const resolved = await request(app)
      .post(`/api/institutions/${alphaId}/records/${recordId}/fields/receivingCourseCodes/resolve`)
      .set('Cookie', adminCookie)
      .send({ sourceId: queue.body.items[0].sourceId });
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    const empty = await request(app).get(`${base()}/conflicts`).set('Cookie', adminCookie);
    expect(empty.body.items).toHaveLength(0);
    const after = await RecordModel.findById(recordId);
    expect(after!.fields.get('receivingCourseCodes')!.value).toEqual(['ENGL 1302']);
    expect(after!.fields.get('receivingCourseCodes')!.status).toBe('verified');

    // A verified field is never overwritten even when Banner is the source of truth.
    await patch(id, {
      settings: {
        sourceOfTruth: 'external',
        ethosBaseUrl: 'https://integrate.elluciancloud.com',
        institutionCode: '003594',
      },
    });
    await retest(id);
    await RecordModel.updateOne(
      { _id: recordId },
      { $set: { 'fields.receivingCourseCodes.value': ['ENGL 1301'] } },
    );
    const ext = await run(id, 'run');
    expect(ext.status).toBe(200);
    const still = await RecordModel.findById(recordId);
    expect(still!.fields.get('receivingCourseCodes')!.value).toEqual(['ENGL 1301']);
    expect(still!.rollup.hasConflict).toBe(true);
  });

  it("'EDMO wins' pushes without touching EDMO; 'campus wins' updates unverified fields", async () => {
    const id = await setUpBanner('edmo');
    await run(id, 'run'); // imports ten rules
    // Make EDMO differ from Banner on an imported (unverified) rule.
    const rec = await RecordModel.findOne({
      institutionId: alphaId,
      bucket: 'equivalency',
      key: /Lakeshore CC.*ENGL 102/i,
    });
    expect(rec).toBeTruthy();
    const f = rec!.fields.get('minGrade')!;
    f.value = 'B';
    rec!.fields.set('minGrade', f);
    rec!.markModified('fields');
    await rec!.save();

    let r = await run(id, 'run');
    expect(
      r.body.run.records.some((x: { outcome: string }) => /pushed EDMO's version/.test(x.outcome)),
    ).toBe(true);
    expect((await RecordModel.findById(rec!._id))!.fields.get('minGrade')!.value).toBe('B');
    expect(
      (await request(app).get(`${base()}/conflicts`).set('Cookie', adminCookie)).body.items,
    ).toHaveLength(0);

    await patch(id, {
      settings: {
        sourceOfTruth: 'external',
        ethosBaseUrl: 'https://integrate.elluciancloud.com',
        institutionCode: '003594',
      },
    });
    await retest(id);
    r = await run(id, 'run');
    expect(
      r.body.run.records.some((x: { outcome: string }) => /updated from Banner/.test(x.outcome)),
    ).toBe(true);
    expect((await RecordModel.findById(rec!._id))!.fields.get('minGrade')!.value).not.toBe('B');
  });
});
