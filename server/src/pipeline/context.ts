import type { Types } from 'mongoose';
import type { Logger } from 'pino';
import type { LLMProvider, LLMUsage } from '../llm/types.js';
import { Job } from '../models/Job.js';

/** What every pipeline stage needs: ids, the provider, the budget and a logger. */
export interface RunContext {
  jobId: Types.ObjectId;
  sourceId: Types.ObjectId;
  institutionId: Types.ObjectId;
  provider: LLMProvider;
  budgetUsd: number;
  concurrency: number;
  log: Logger;
  /** Called after each model call so the queue can extend its lock. */
  keepAlive: () => Promise<void>;
}

export class BudgetExceededError extends Error {
  constructor(
    public readonly spentUsd: number,
    public readonly budgetUsd: number,
  ) {
    super(`Budget of $${budgetUsd.toFixed(2)} exceeded (spent $${spentUsd.toFixed(2)})`);
    this.name = 'BudgetExceededError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled by the admin');
    this.name = 'CancelledError';
  }
}

export async function throwIfCancelled(ctx: RunContext): Promise<void> {
  if (await Job.exists({ _id: ctx.jobId, cancelRequested: true })) throw new CancelledError();
}

/** Adds a call's tokens and cost to the job; throws once the cap is passed. */
export async function recordUsage(ctx: RunContext, usage: LLMUsage): Promise<void> {
  const updated = await Job.findOneAndUpdate(
    { _id: ctx.jobId },
    {
      $inc: {
        'tokens.input': usage.inputTokens,
        'tokens.output': usage.outputTokens,
        actualCostUsd: usage.costUsd,
      },
    },
    { returnDocument: 'after', projection: { actualCostUsd: 1 } },
  );
  await ctx.keepAlive();
  const spent = updated?.actualCostUsd ?? 0;
  if (ctx.budgetUsd > 0 && spent > ctx.budgetUsd)
    throw new BudgetExceededError(spent, ctx.budgetUsd);
}

export async function pushJobError(
  ctx: RunContext,
  message: string,
  extra: { page?: number; chunkId?: string } = {},
): Promise<void> {
  await Job.updateOne(
    { _id: ctx.jobId },
    { $push: { errorLog: { at: new Date(), message, ...extra } } },
  );
}

/** Runs `fn` over `items` with at most `limit` in flight. Errors propagate after draining. */
export async function runPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: 'fulfilled', value: await fn(items[i]!, i) };
      } catch (err) {
        results[i] = { status: 'rejected', reason: err };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * A queue that is fed while workers drain it. `next()` waits for an item until the queue is
 * closed, after which it returns undefined once nothing is left. With a comparator the items
 * wait in priority order.
 */
export class WorkQueue<T> {
  private readonly items: T[] = [];
  private closed = false;
  private waiters: (() => void)[] = [];

  constructor(private readonly compare?: (a: T, b: T) => number) {}

  push(...items: T[]): void {
    if (items.length === 0) return;
    this.items.push(...items);
    if (this.compare) this.items.sort(this.compare);
    this.wake();
  }

  close(): void {
    this.closed = true;
    this.wake();
  }

  async next(): Promise<T | undefined> {
    for (;;) {
      if (this.items.length > 0) return this.items.shift();
      if (this.closed) return undefined;
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }
}

/** Runs `fn` over a queue's items with at most `limit` in flight, until it is closed and empty. */
export async function drainQueue<T>(
  queue: WorkQueue<T>,
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const workers = Array.from({ length: Math.max(1, limit) }, async () => {
    for (;;) {
      const item = await queue.next();
      if (item === undefined) return;
      await fn(item);
    }
  });
  await Promise.all(workers);
}
