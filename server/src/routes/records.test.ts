import request from 'supertest';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { RecordModel } from '../models/Record.js';
import { mergeRecord, type IncomingField, type IncomingRecord } from '../pipeline/merge.js';
import { login, makeInstitution, makeUser, type InstitutionDocLike } from '../test/helpers.js';

const app = createApp();
let inst: InstitutionDocLike;
let other: InstitutionDocLike;
let admin: string;
let otherAdmin: string;
const sourceA = new Types.ObjectId();
const sourceB = new Types.ObjectId();
const job = new Types.ObjectId();

function field(value: unknown, extra: Partial<IncomingField> = {}): IncomingField {
  return {
    value,
    confidence: 'high',
    flags: [],
    quote: `q:${String(value)}`,
    page: 3,
    found: true,
    boxes: null,
    ...extra,
  };
}

function incoming(
  key: string,
  sourceId: Types.ObjectId,
  fields: Record<string, IncomingField>,
  institutionId: Types.ObjectId = inst._id,
): IncomingRecord {
  return { institutionId, bucket: 'course', key, sourceId, jobId: job, fields };
}

async function seedCourse(key: string, extra: Record<string, IncomingField> = {}) {
  await mergeRecord(
    incoming(key, sourceA, {
      courseCode: field(key),
      title: field(`Title of ${key}`),
      creditsMin: field(3),
      ...extra,
    }),
  );
  return (await RecordModel.findOne({ institutionId: inst._id, key }))!;
}

/** A second source that disagrees on the credits, so the field carries a conflict. */
async function seedConflict(key: string) {
  const doc = await seedCourse(key);
  await mergeRecord(incoming(key, sourceB, { creditsMin: field(4, { page: 9 }) }));
  return (await RecordModel.findById(doc._id))!;
}

const base = () => `/api/institutions/${inst.id}/records`;

beforeEach(async () => {
  inst = await makeInstitution('Alpha University');
  other = await makeInstitution('Beta College');
  await makeUser('alpha@example.edu', 'client_admin', inst._id);
  await makeUser('beta@example.edu', 'client_admin', other._id);
  admin = await login(app, 'alpha@example.edu');
  otherAdmin = await login(app, 'beta@example.edu');
});

describe('editing fields', () => {
  it('sets the value, logs the edit with the user, and holds against a later extraction', async () => {
    const doc = await seedCourse('ENGL 1301');
    const res = await request(app)
      .patch(`${base()}/${doc.id}/fields/creditsMin`)
      .set('Cookie', admin)
      .send({ value: 4 });
    expect(res.status).toBe(200);
    expect(res.body.record.fields.creditsMin).toMatchObject({
      value: 4,
      extractedValue: 3,
      status: 'edited',
    });
    expect(res.body.record.reviewStatus).toBe('in_review');

    const history = await request(app).get(`${base()}/${doc.id}/history`).set('Cookie', admin);
    expect(history.status).toBe(200);
    expect(history.body.entries).toHaveLength(1);
    expect(history.body.entries[0]).toMatchObject({
      action: 'edit',
      field: 'creditsMin',
      oldValue: 3,
      newValue: 4,
      user: { name: 'alpha', email: 'alpha@example.edu' },
    });
    expect(Date.now() - Date.parse(history.body.entries[0].createdAt)).toBeLessThan(10_000);

    // A later run, even from the same source with a "better" value, leaves the edit alone.
    await mergeRecord(incoming('ENGL 1301', sourceA, { creditsMin: field(5) }));
    await mergeRecord(incoming('ENGL 1301', sourceB, { creditsMin: field(6) }));
    const after = await RecordModel.findById(doc._id);
    expect(after!.fields.get('creditsMin')).toMatchObject({
      value: 4,
      status: 'edited',
      conflicts: [],
    });
  });

  it('rejects values that do not fit the field and names unknown fields', async () => {
    const doc = await seedCourse('ENGL 1301');
    const bad = await request(app)
      .patch(`${base()}/${doc.id}/fields/creditsMin`)
      .set('Cookie', admin)
      .send({ value: 'three' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/creditsMin/);
    const unknown = await request(app)
      .patch(`${base()}/${doc.id}/fields/totalCredits`)
      .set('Cookie', admin)
      .send({ value: 1 });
    expect(unknown.status).toBe(400);
    const level = await request(app)
      .patch(`${base()}/${doc.id}/fields/courseLevel`)
      .set('Cookie', admin)
      .send({ value: 'bogus' });
    expect(level.status).toBe(400);
    expect(await AuditLog.countDocuments({ recordId: { $ne: null } })).toBe(0);
  });

  it('re-keys the record when an identity field changes and refuses a taken key', async () => {
    const doc = await seedCourse('ENGL 1301');
    await seedCourse('ENGL 1303');
    const moved = await request(app)
      .patch(`${base()}/${doc.id}/fields/courseCode`)
      .set('Cookie', admin)
      .send({ value: 'engl 1302' });
    expect(moved.status).toBe(200);
    expect(moved.body.record.key).toBe('ENGL 1302');
    const taken = await request(app)
      .patch(`${base()}/${doc.id}/fields/courseCode`)
      .set('Cookie', admin)
      .send({ value: 'ENGL 1303' });
    expect(taken.status).toBe(409);
    expect((await RecordModel.findById(doc._id))!.key).toBe('ENGL 1302');
  });
});

describe('verifying', () => {
  it('verifies one field, then the record, resolving open conflicts to the kept value', async () => {
    const doc = await seedConflict('ENGL 1301');
    expect(doc.fields.get('creditsMin')!.conflicts).toHaveLength(1);

    const one = await request(app)
      .post(`${base()}/${doc.id}/fields/title/verify`)
      .set('Cookie', admin);
    expect(one.status).toBe(200);
    expect(one.body.record.fields.title.status).toBe('verified');
    expect(one.body.record.reviewStatus).toBe('in_review');

    const all = await request(app).post(`${base()}/${doc.id}/verify`).set('Cookie', admin);
    expect(all.status).toBe(200);
    expect(all.body.record.reviewStatus).toBe('verified');
    expect(all.body.record.fields.creditsMin).toMatchObject({
      value: 3,
      status: 'verified',
      conflicts: [],
    });

    const history = await request(app).get(`${base()}/${doc.id}/history`).set('Cookie', admin);
    const actions = history.body.entries.map((e: { action: string; field: string | null }) => [
      e.action,
      e.field,
    ]);
    expect(actions).toEqual([
      ['verify', null],
      ['resolve_conflict', 'creditsMin'],
      ['verify', 'title'],
    ]);
    const resolved = history.body.entries.find(
      (e: { action: string }) => e.action === 'resolve_conflict',
    );
    expect(resolved.oldValue.candidates).toEqual([{ sourceId: sourceB.toString(), value: 4 }]);
    expect(resolved.newValue).toBe(3);

    // Verifying again changes nothing and logs nothing.
    await request(app).post(`${base()}/${doc.id}/verify`).set('Cookie', admin);
    expect(await AuditLog.countDocuments({ recordId: doc._id })).toBe(3);
  });

  it('resolves a conflict by picking a source or typing a value', async () => {
    const a = await seedConflict('ENGL 1301');
    const picked = await request(app)
      .post(`${base()}/${a.id}/fields/creditsMin/resolve`)
      .set('Cookie', admin)
      .send({ sourceId: sourceB.toString() });
    expect(picked.status).toBe(200);
    expect(picked.body.record.fields.creditsMin).toMatchObject({
      value: 4,
      extractedValue: 3,
      status: 'verified',
      conflicts: [],
    });

    const b = await seedConflict('ENGL 1302');
    const typed = await request(app)
      .post(`${base()}/${b.id}/fields/creditsMin/resolve`)
      .set('Cookie', admin)
      .send({ value: 5 });
    expect(typed.status).toBe(200);
    expect(typed.body.record.fields.creditsMin.value).toBe(5);

    const again = await request(app)
      .post(`${base()}/${b.id}/fields/creditsMin/resolve`)
      .set('Cookie', admin)
      .send({ value: 6 });
    expect(again.status).toBe(400); // no open conflict any more

    const c = await seedConflict('ENGL 1303');
    const stranger = await request(app)
      .post(`${base()}/${c.id}/fields/creditsMin/resolve`)
      .set('Cookie', admin)
      .send({ sourceId: new Types.ObjectId().toString() });
    expect(stranger.status).toBe(400);
    const both = await request(app)
      .post(`${base()}/${c.id}/fields/creditsMin/resolve`)
      .set('Cookie', admin)
      .send({ sourceId: sourceB.toString(), value: 1 });
    expect(both.status).toBe(400);
  });

  it('bulk verifies by id and every unverified high-confidence record of a bucket', async () => {
    const high1 = await seedCourse('ENGL 1301');
    const high2 = await seedCourse('ENGL 1302');
    const low = await seedCourse('ENGL 1303', { title: field('Low', { confidence: 'low' }) });

    const before = await request(app).get(`${base()}/counts`).set('Cookie', admin);
    expect(before.body.counts.course).toMatchObject({
      total: 3,
      highConfidence: 2,
      highUnverified: 2,
    });

    const byFilter = await request(app)
      .post(`${base()}/verify`)
      .set('Cookie', admin)
      .send({ bucket: 'course', confidence: 'high' });
    expect(byFilter.status).toBe(200);
    expect(byFilter.body.verified).toBe(2);
    for (const id of [high1._id, high2._id]) {
      expect((await RecordModel.findById(id))!.reviewStatus).toBe('verified');
    }
    expect((await RecordModel.findById(low._id))!.reviewStatus).toBe('unreviewed');

    const after = await request(app).get(`${base()}/counts`).set('Cookie', admin);
    expect(after.body.counts.course).toMatchObject({ verified: 2, highUnverified: 0 });

    const byIds = await request(app)
      .post(`${base()}/verify`)
      .set('Cookie', admin)
      .send({ ids: [low.id, high1.id] });
    expect(byIds.body.verified).toBe(1); // high1 was already verified
    expect(await AuditLog.countDocuments({ action: 'verify', field: null })).toBe(3);
  });
});

describe('manual records and soft delete', () => {
  it('adds a record the extraction missed and refuses a duplicate key', async () => {
    const res = await request(app)
      .post(base())
      .set('Cookie', admin)
      .send({
        bucket: 'course',
        values: { courseCode: 'math 2413', title: ' Calculus I ', creditsMin: 4 },
      });
    expect(res.status).toBe(201);
    expect(res.body.record).toMatchObject({
      key: 'MATH 2413',
      origin: 'manual',
      reviewStatus: 'in_review',
    });
    expect(res.body.record.fields.title).toMatchObject({
      value: 'Calculus I',
      extractedValue: null,
      status: 'edited',
      provenance: [],
    });
    expect(res.body.record.fields.description.value).toBeNull();

    const keys = await request(app).get(`${base()}/keys?bucket=course`).set('Cookie', admin);
    expect(keys.body.keys['MATH 2413']).toBe(res.body.record.id);

    const history = await request(app)
      .get(`${base()}/${res.body.record.id}/history`)
      .set('Cookie', admin);
    expect(history.body.entries[0]).toMatchObject({ action: 'add', field: null });

    const dup = await request(app)
      .post(base())
      .set('Cookie', admin)
      .send({ bucket: 'course', values: { courseCode: 'MATH-2413' } });
    expect(dup.status).toBe(409);
    const noIdentity = await request(app)
      .post(base())
      .set('Cookie', admin)
      .send({ bucket: 'course', values: { title: 'Nameless' } });
    expect(noIdentity.status).toBe(400);
    const badField = await request(app)
      .post(base())
      .set('Cookie', admin)
      .send({ bucket: 'course', values: { courseCode: 'X 1', totalCredits: 3 } });
    expect(badField.status).toBe(400);
  });

  it('soft deletes with restore, keeping deleted records out of lists, keys and counts', async () => {
    const doc = await seedCourse('ENGL 1301');
    const del = await request(app).delete(`${base()}/${doc.id}`).set('Cookie', admin);
    expect(del.status).toBe(200);
    expect(del.body.record.deleted).toBe(true);

    const list = await request(app).get(`${base()}?bucket=course`).set('Cookie', admin);
    expect(list.body.items).toEqual([]);
    const trash = await request(app).get(`${base()}?bucket=course&deleted=1`).set('Cookie', admin);
    expect(trash.body.items).toHaveLength(1);
    const counts = await request(app).get(`${base()}/counts`).set('Cookie', admin);
    expect(counts.body.counts.course.total).toBe(0);
    const keys = await request(app).get(`${base()}/keys?bucket=course`).set('Cookie', admin);
    expect(keys.body.keys).toEqual({});

    const restored = await request(app).post(`${base()}/${doc.id}/restore`).set('Cookie', admin);
    expect(restored.body.record.deleted).toBe(false);
    const history = await request(app).get(`${base()}/${doc.id}/history`).set('Cookie', admin);
    expect(history.body.entries.map((e: { action: string }) => e.action)).toEqual([
      'restore',
      'delete',
    ]);
  });
});

describe('workspace isolation', () => {
  it('hides records from another institution and ignores their ids in bulk verify', async () => {
    const doc = await seedCourse('ENGL 1301');
    const edit = await request(app)
      .patch(`${base()}/${doc.id}/fields/title`)
      .set('Cookie', otherAdmin)
      .send({ value: 'Nope' });
    expect(edit.status).toBe(403);
    const viaOwnWorkspace = await request(app)
      .patch(`/api/institutions/${other.id}/records/${doc.id}/fields/title`)
      .set('Cookie', otherAdmin)
      .send({ value: 'Nope' });
    expect(viaOwnWorkspace.status).toBe(404);
    const bulk = await request(app)
      .post(`/api/institutions/${other.id}/records/verify`)
      .set('Cookie', otherAdmin)
      .send({ ids: [doc.id] });
    expect(bulk.body.verified).toBe(0);
    expect((await RecordModel.findById(doc._id))!.fields.get('title')!.value).toBe(
      'Title of ENGL 1301',
    );
  });
});
