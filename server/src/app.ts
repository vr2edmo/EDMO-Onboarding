import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env, isProd, isTest, REPO_ROOT } from './config/env.js';
import { logger } from './lib/logger.js';
import { attachUser, viewAsReadOnly } from './auth/middleware.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { institutionsRouter } from './routes/institutions.js';
import { sourcesRouter } from './routes/sources.js';
import { jobsRouter } from './routes/jobs.js';
import { recordsRouter } from './routes/records.js';
import { auditRouter } from './routes/audit.js';
import { staffRouter } from './routes/staff.js';
import { productsRouter } from './routes/products.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { contractsRouter } from './routes/contracts.js';
import { institutionRequestsRouter, requestsInboxRouter } from './routes/requests.js';
import { settingsRouter } from './routes/settings.js';
import { notificationsRouter } from './routes/notifications.js';
import { entitlementsV1Router } from './routes/v1/entitlements.js';
import { usageV1Router } from './routes/v1/usage.js';
import { usageRouter } from './routes/usage.js';
import { invoicesRouter } from './routes/invoices.js';
import { teamRouter } from './routes/team.js';
import { invitesRouter } from './routes/invites.js';
import { productUsersRouter } from './routes/productUsers.js';
import { connectorsRouter } from './routes/connectors.js';
import { onboardingRouter } from './routes/onboarding.js';

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // The API only returns JSON; the client bundle sets its own policy when served from here.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  if (!isTest) {
    app.use(
      pinoHttp({
        logger,
        autoLogging: { ignore: (req) => req.url === '/api/health' },
        customLogLevel: (_req, res, err) => {
          if (err || res.statusCode >= 500) return 'error';
          if (res.statusCode >= 400) return 'warn';
          return 'info';
        },
      }),
    );
  }

  app.use(attachUser);
  app.use(viewAsReadOnly);

  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/institutions/:institutionId/sources', sourcesRouter);
  app.use('/api/institutions/:institutionId/jobs', jobsRouter);
  app.use('/api/institutions/:institutionId/records', recordsRouter);
  app.use('/api/institutions/:institutionId/audit', auditRouter);
  app.use('/api/institutions/:institutionId/subscriptions', subscriptionsRouter);
  app.use('/api/institutions/:institutionId/contracts', contractsRouter);
  app.use('/api/institutions/:institutionId/requests', institutionRequestsRouter);
  app.use('/api/institutions/:institutionId/usage', usageRouter);
  app.use('/api/institutions/:institutionId/invoices', invoicesRouter);
  app.use('/api/institutions/:institutionId/team', teamRouter);
  app.use('/api/institutions/:institutionId/connectors', connectorsRouter);
  app.use('/api/institutions/:institutionId/onboarding', onboardingRouter);
  app.use('/api/institutions/:institutionId/products/:productId/users', productUsersRouter);
  app.use('/api/invites', invitesRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/requests', requestsInboxRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/notifications', notificationsRouter);
  // Product-facing APIs, authenticated with product API keys rather than sessions.
  app.use('/api/v1/entitlements', entitlementsV1Router);
  app.use('/api/v1/usage', usageV1Router);
  app.use('/api/institutions', institutionsRouter);
  app.use('/api', notFoundHandler);

  // In production the built client is served from the same process.
  const clientDist = path.join(REPO_ROOT, 'client', 'dist');
  if (isProd && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
