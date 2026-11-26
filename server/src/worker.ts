import { connectDb, disconnectDb } from './config/db.js';
import { logger } from './lib/logger.js';
import { createAgenda, defineJobs, JOB_NAMES } from './jobs/agenda.js';
import { resumeInterruptedJobs } from './jobs/resume.js';

async function main(): Promise<void> {
  await connectDb();
  const agenda = createAgenda();
  defineJobs(agenda);
  const resumed = await resumeInterruptedJobs(agenda);
  if (resumed > 0)
    logger.info({ resumed }, 'Re-queued ingest jobs interrupted by the last shutdown');
  await agenda.start();
  await agenda.every('1 minute', JOB_NAMES.heartbeat, {}, { skipImmediate: false });
  await agenda.every('5 minutes', JOB_NAMES.connectorSchedule, {}, { skipImmediate: false });
  await agenda.every('1 day', JOB_NAMES.onboardingStuck, {}, { skipImmediate: false });
  logger.info('Worker ready (Agenda queue started)');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Worker shutting down');
    await agenda.stop();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
