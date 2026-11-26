import { Router, type RequestHandler } from 'express';
import {
  createConnectorSchema,
  hasPermission,
  inviteConnectorDelegateSchema,
  updateConnectorSchema,
  type Permission,
} from '@tce/shared';
import { z } from 'zod';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { forbidden } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { toRunDto, toRunSummary } from '../models/ConnectorRun.js';
import {
  CONNECTOR_DEFINITIONS,
  approveConnector,
  clearSecret,
  completeSetup,
  createConnector,
  deleteConnector,
  inviteConnectorDelegate,
  listConnectors,
  listRuns,
  loadConnector,
  loadRun,
  runConnector,
  toConnectorDto,
  toDefinitionDto,
  updateConnector,
} from '../services/connectors.js';
import { listRuleConflicts } from '../services/ruleSync.js';

/** Connectors in one institution: definitions, the setup wizard, runs and health. */
export const connectorsRouter = Router({ mergeParams: true });

connectorsRouter.use(requireAuth, requireInstitutionAccess(), requirePermission('connectors.view'));

/**
 * A delegate invited from the wizard holds `connectors.manage` on one connector only. Every
 * route that touches a connector checks the permission against that connector's id, and
 * creating a new one needs an unscoped grant.
 */
function requireOnConnector(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    const institutionId = objectIdParam(req, 'institutionId');
    const resourceId =
      typeof req.params.connectorId === 'string' ? objectIdParam(req, 'connectorId') : '__new__';
    if (
      !hasPermission(req.user!, permission, {
        institutionId,
        resourceType: 'connector',
        resourceId,
      })
    ) {
      next(forbidden('You do not have permission for this connector'));
      return;
    }
    next();
  };
}

connectorsRouter.get('/definitions', (_req, res) => {
  res.json({ items: CONNECTOR_DEFINITIONS.map(toDefinitionDto) });
});

/** The conflict queue: rules where a campus system and EDMO disagree, waiting for a person. */
connectorsRouter.get('/conflicts', async (req, res) => {
  res.json({ items: await listRuleConflicts(objectIdParam(req, 'institutionId')) });
});

connectorsRouter.get('/', async (req, res) => {
  res.json({ items: await listConnectors(objectIdParam(req, 'institutionId'), req.user!) });
});

connectorsRouter.post('/', requireOnConnector('connectors.manage'), async (req, res) => {
  const input = parse(createConnectorSchema, req.body);
  const doc = await createConnector(objectIdParam(req, 'institutionId'), input, req.user!);
  res.status(201).json({ connector: await toConnectorDto(doc) });
});

connectorsRouter.get('/:connectorId', requireOnConnector('connectors.view'), async (req, res) => {
  const doc = await loadConnector(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'connectorId'),
  );
  res.json({ connector: await toConnectorDto(doc) });
});

connectorsRouter.patch(
  '/:connectorId',
  requireOnConnector('connectors.manage'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    const input = parse(updateConnectorSchema, req.body);
    await updateConnector(doc, input, req.user!);
    res.json({ connector: await toConnectorDto(doc) });
  },
);

connectorsRouter.post(
  '/:connectorId/complete',
  requireOnConnector('connectors.manage'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    await completeSetup(doc, req.user!);
    res.json({ connector: await toConnectorDto(doc) });
  },
);

connectorsRouter.delete(
  '/:connectorId',
  requireOnConnector('connectors.manage'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    await deleteConnector(doc, req.user!);
    res.status(204).end();
  },
);

connectorsRouter.delete(
  '/:connectorId/secrets/:key',
  requireOnConnector('connectors.manage'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    await clearSecret(doc, parse(z.string().regex(/^\w{1,40}$/), req.params.key), req.user!);
    res.json({ connector: await toConnectorDto(doc) });
  },
);

const runKindSchema = z.object({ kind: z.enum(['dry_run', 'run']).default('run') });

connectorsRouter.post(
  '/:connectorId/test',
  requireOnConnector('connectors.manage'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    const run = await runConnector(doc, 'test', req.user!);
    res.json({ run: toRunDto(run), connector: await toConnectorDto(doc) });
  },
);

connectorsRouter.post(
  '/:connectorId/run',
  requireOnConnector('connectors.manage'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    const { kind } = parse(runKindSchema, req.body ?? {});
    const run = await runConnector(doc, kind, req.user!);
    res.json({ run: toRunDto(run), connector: await toConnectorDto(doc) });
  },
);

/** Go-live approval (four-eyes: not the person who configured it, where there is a choice). */
connectorsRouter.post(
  '/:connectorId/approve',
  requireOnConnector('connectors.approve'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    await approveConnector(doc, req.user!);
    res.json({ connector: await toConnectorDto(doc) });
  },
);

connectorsRouter.get(
  '/:connectorId/runs',
  requireOnConnector('connectors.view'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    res.json({ items: (await listRuns(doc)).map(toRunSummary) });
  },
);

connectorsRouter.get(
  '/:connectorId/runs/:runId',
  requireOnConnector('connectors.view'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    res.json({ run: toRunDto(await loadRun(doc, objectIdParam(req, 'runId'))) });
  },
);

/** "Invite someone to set this up" (needs team.manage as well as the connector permission). */
connectorsRouter.post(
  '/:connectorId/invite',
  requireOnConnector('connectors.manage'),
  requirePermission('team.manage'),
  async (req, res) => {
    const doc = await loadConnector(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'connectorId'),
    );
    const input = parse(inviteConnectorDelegateSchema, req.body);
    const result = await inviteConnectorDelegate(doc, input, req.user!);
    res.status(201).json({ ...result, connector: await toConnectorDto(doc) });
  },
);
