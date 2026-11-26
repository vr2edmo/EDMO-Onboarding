import { env } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { LEGACY_ROLE_MAP } from '@tce/shared';
import { User } from './models/User.js';

async function main(): Promise<void> {
  await connectDb();
  const legacy = await User.collection.countDocuments({
    role: { $in: Object.keys(LEGACY_ROLE_MAP) },
  });
  if (legacy > 0) {
    logger.warn(
      { users: legacy },
      'Users still have pre-console roles and cannot sign in: run `npm run migrate`',
    );
  }
  const app = createApp();
  const server = app.listen(env.API_PORT, () => {
    logger.info(`API listening on http://localhost:${env.API_PORT}`);
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'API shutting down');
    server.close(() => {
      void disconnectDb().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 5_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'API failed to start');
  process.exit(1);
});
