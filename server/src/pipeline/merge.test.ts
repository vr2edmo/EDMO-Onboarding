import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import {
  extendsText,
  mergeRecord,
  valuesEqual,
  type IncomingField,
  type IncomingRecord,
} from './merge.js';
import { RecordModel } from '../models/Record.js';

const inst = new Types.ObjectId();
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

function incoming(sourceId: Types.ObjectId, fields: Record<string, IncomingField>): IncomingRecord {
  return { institutionId: inst, bucket: 'course', key: 'ENGL 1301', sourceId, jobId: job, fields };
}

describe('mergeRecord', () => {
  it('creates, then adds provenance without changing equal values', async () => {
    expect(
      await mergeRecord(incoming(sourceA, { title: field('Composition I'), creditsMin: field(3) })),
    ).toBe('created');
    expect(
      await mergeRecord(incoming(sourceB, { title: field('Composition  I', { page: 9 }) })),
    ).toBe('updated');
    const doc = await RecordModel.findOne({ key: 'ENGL 1301' });
    const title = doc!.fields.get('title')!;
    expect(title.value).toBe('Composition I');
    expect(title.provenance).toHaveLength(2);
    expect(title.conflicts).toEqual([]);
    expect(doc!.sourceIds).toHaveLength(2);
  });

  it('fills nulls, records conflicts from other sources, and keeps same-source values', async () => {
    await mergeRecord(
      incoming(sourceA, { title: field('Composition I'), creditsMin: field(null) }),
    );
    await mergeRecord(incoming(sourceA, { creditsMin: field(3) }));
    let doc = await RecordModel.findOne({ key: 'ENGL 1301' });
    expect(doc!.fields.get('creditsMin')!.value).toBe(3);
    expect(doc!.fields.get('creditsMin')!.extractedValue).toBe(3);

    await mergeRecord(incoming(sourceA, { creditsMin: field(4) }));
    doc = await RecordModel.findOne({ key: 'ENGL 1301' });
    expect(doc!.fields.get('creditsMin')!.value).toBe(3);
    expect(doc!.fields.get('creditsMin')!.conflicts).toEqual([]);

    await mergeRecord(incoming(sourceB, { creditsMin: field(4, { page: 11 }) }));
    doc = await RecordModel.findOne({ key: 'ENGL 1301' });
    expect(doc!.fields.get('creditsMin')!.value).toBe(3);
    expect(doc!.fields.get('creditsMin')!.conflicts).toHaveLength(1);
    expect(doc!.fields.get('creditsMin')!.conflicts[0]).toMatchObject({ value: 4, page: 11 });
    // The same conflict again is not duplicated.
    await mergeRecord(incoming(sourceB, { creditsMin: field(4, { page: 11 }) }));
    doc = await RecordModel.findOne({ key: 'ENGL 1301' });
    expect(doc!.fields.get('creditsMin')!.conflicts).toHaveLength(1);
  });

  it('lets a longer description from the same source replace a cut-off one', async () => {
    const short = 'Intensive study of and practice in writing processes, from invention and';
    const long = `${short} researching to drafting, revising, and editing.`;
    await mergeRecord(incoming(sourceA, { description: field(short) }));
    await mergeRecord(incoming(sourceA, { description: field(long) }));
    const doc = await RecordModel.findOne({ key: 'ENGL 1301' });
    expect(doc!.fields.get('description')!.value).toBe(long);
    // but not the other way round
    await mergeRecord(incoming(sourceA, { description: field(short) }));
    expect(
      (await RecordModel.findOne({ key: 'ENGL 1301' }))!.fields.get('description')!.value,
    ).toBe(long);
  });

  it('never overwrites a field the admin edited or verified', async () => {
    await mergeRecord(incoming(sourceA, { title: field('Composition I') }));
    const doc = await RecordModel.findOne({ key: 'ENGL 1301' });
    const t = doc!.fields.get('title')!;
    t.value = 'Composition One';
    t.status = 'edited';
    doc!.markModified('fields');
    await doc!.save();
    await mergeRecord(incoming(sourceB, { title: field('Composition I') }));
    const after = await RecordModel.findOne({ key: 'ENGL 1301' });
    expect(after!.fields.get('title')!.value).toBe('Composition One');
    expect(after!.fields.get('title')!.provenance).toHaveLength(2);
    expect(after!.reviewStatus).toBe('in_review');
  });

  it('helpers compare text loosely and detect extensions', () => {
    expect(valuesEqual('a  b', 'a b')).toBe(true);
    expect(valuesEqual(['a'], ['a'])).toBe(true);
    expect(valuesEqual(3, '3')).toBe(false);
    expect(extendsText('abc', 'abcdef')).toBe(false); // too short to be sure
    expect(
      extendsText('a twenty character text here', 'a twenty character text here and more'),
    ).toBe(true);
  });
});
