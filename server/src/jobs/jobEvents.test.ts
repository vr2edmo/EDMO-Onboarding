import { describe, expect, it } from 'vitest';
import type { Job as JobDto } from '@tce/shared';
import { Types } from 'mongoose';
import { JobEventHub } from './jobEvents.js';
import { Job } from '../models/Job.js';

describe('JobEventHub', () => {
  it('delivers new and updated jobs to the workspace that owns them', async () => {
    const hub = new JobEventHub(60_000);
    const a = new Types.ObjectId();
    const b = new Types.ObjectId();
    const gotA: JobDto[] = [];
    const gotB: JobDto[] = [];
    const offA = hub.subscribe(a.toString(), (j) => gotA.push(j));
    const offB = hub.subscribe(b.toString(), (j) => gotB.push(j));

    const job = await Job.create({
      institutionId: a,
      sourceId: new Types.ObjectId(),
      kind: 'ingest',
    });
    await hub.poll();
    expect(gotA.map((j) => j.id)).toEqual([job.id]);
    expect(gotB).toEqual([]);

    await hub.poll();
    expect(gotA).toHaveLength(1); // unchanged job is not re-sent

    await new Promise((r) => setTimeout(r, 5));
    await Job.updateOne({ _id: job._id }, { $set: { 'counts.pagesProcessed': 7 } });
    await hub.poll();
    expect(gotA).toHaveLength(2);
    expect(gotA[1]!.counts.pagesProcessed).toBe(7);

    offA();
    offB();
    expect(hub.subscriberCount).toBe(0);
  });
});
