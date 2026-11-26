import { Router } from 'express';
import type { Job as JobDto } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { objectIdParam } from '../lib/validate.js';
import { jobEvents } from '../jobs/jobEvents.js';
import { Job, toJobDto } from '../models/Job.js';

export const jobsRouter = Router({ mergeParams: true });

jobsRouter.use(requireAuth, requireInstitutionAccess(), requirePermission('catalog.view'));

/** Recent jobs in a workspace, newest first. */
jobsRouter.get('/', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  const docs = await Job.find({ institutionId }).sort({ createdAt: -1 }).limit(100);
  const items: JobDto[] = docs.map((d) => toJobDto(d));
  res.json({ items });
});

/**
 * Live job progress as Server-Sent Events. Sends every active job on connect, then each job
 * document as it changes. The client reconnects on its own (EventSource) after a drop.
 */
jobsRouter.get('/events', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');

  const send = (job: JobDto) => {
    res.write(`event: job\ndata: ${JSON.stringify(job)}\n\n`);
  };

  const active = await Job.find({ institutionId, status: { $in: ['queued', 'running'] } });
  for (const doc of active) send(toJobDto(doc));

  const unsubscribe = jobEvents.subscribe(institutionId, send);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(ping);
    unsubscribe();
  });
});
