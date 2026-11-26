import { Types } from 'mongoose';
import type { Job as JobDto } from '@tce/shared';
import { logger } from '../lib/logger.js';
import { Job, toJobDto, type JobFields } from '../models/Job.js';

type Listener = (job: JobDto) => void;
type JobLean = JobFields & { _id: Types.ObjectId };

/** How often the API checks the jobs collection for updates while anyone is listening. */
export const JOB_POLL_MS = 1000;

/**
 * Fans job updates out to SSE subscribers. The worker writes progress to the `jobs`
 * collection; the API polls it (once per second, for all subscribed workspaces at once)
 * rather than using change streams, which need a replica set. No Redis, no extra process.
 */
export class JobEventHub {
  private readonly subscribers = new Map<string, Set<Listener>>();
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private since = new Date(0);
  private readonly sent = new Map<string, number>();

  constructor(private readonly pollMs = JOB_POLL_MS) {}

  subscribe(institutionId: string, listener: Listener): () => void {
    let set = this.subscribers.get(institutionId);
    if (!set) {
      set = new Set();
      this.subscribers.set(institutionId, set);
    }
    set.add(listener);
    if (!this.timer) {
      this.since = new Date(Date.now() - this.pollMs);
      this.timer = setInterval(() => void this.poll(), this.pollMs);
      this.timer.unref();
    }
    return () => {
      set.delete(listener);
      if (set.size === 0) this.subscribers.delete(institutionId);
      if (this.subscribers.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
        this.sent.clear();
      }
    };
  }

  get subscriberCount(): number {
    let n = 0;
    for (const set of this.subscribers.values()) n += set.size;
    return n;
  }

  /** Exposed for tests; the interval calls it. */
  async poll(): Promise<void> {
    if (this.polling || this.subscribers.size === 0) return;
    this.polling = true;
    try {
      const ids = [...this.subscribers.keys()].map((id) => new Types.ObjectId(id));
      const docs = (await Job.find({ institutionId: { $in: ids }, updatedAt: { $gte: this.since } })
        .sort({ updatedAt: 1 })
        .lean()
        .exec()) as unknown as JobLean[];
      for (const doc of docs) {
        const key = doc._id.toString();
        const ts = doc.updatedAt.getTime();
        if (this.sent.get(key) === ts) continue;
        this.sent.set(key, ts);
        const listeners = this.subscribers.get(doc.institutionId.toString());
        if (!listeners) continue;
        const dto = toJobDto(doc);
        for (const listener of listeners) listener(dto);
      }
      const last = docs.at(-1);
      if (last) this.since = last.updatedAt;
      if (this.sent.size > 5000) this.sent.clear();
    } catch (err) {
      logger.error({ err }, 'Job event poll failed');
    } finally {
      this.polling = false;
    }
  }
}

export const jobEvents = new JobEventHub();
