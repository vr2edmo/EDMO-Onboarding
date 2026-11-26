import { Router } from 'express';
import { settingsInputSchema } from '@tce/shared';
import { requireAuth, requirePermission } from '../auth/middleware.js';
import { parse } from '../lib/validate.js';
import { diffFields, logAudit } from '../services/audit.js';
import { loadSettings, toSettingsDto, updateSettings } from '../services/settings.js';

/** Global settings (Super Admin). */
export const settingsRouter = Router();

settingsRouter.use(requireAuth, requirePermission('settings.manage'));

settingsRouter.get('/', async (_req, res) => {
  res.json({ settings: toSettingsDto(await loadSettings()) });
});

settingsRouter.put('/', async (req, res) => {
  const input = parse(settingsInputSchema, req.body);
  const before = toSettingsDto(await loadSettings());
  const doc = await updateSettings(input);
  const after = toSettingsDto(doc);
  const diff = diffFields(
    { requestsCrmWebhook: before.requestsCrmWebhook },
    { requestsCrmWebhook: after.requestsCrmWebhook },
  );
  if (diff) {
    await logAudit(req.user!, {
      institutionId: null,
      action: 'settings_update',
      target: { type: 'settings', label: 'Global settings' },
      before: diff.before,
      after: diff.after,
    });
  }
  res.json({ settings: after });
});
