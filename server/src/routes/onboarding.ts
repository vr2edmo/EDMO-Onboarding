import { Router } from 'express';
import { updateChecklistStepSchema } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { Institution, type InstitutionDoc } from '../models/Institution.js';
import { goLive, loadOnboarding, runGoLiveCheck, updateStep } from '../services/onboarding.js';

/** The go-live checklist: computed from the institution's data, with owners and due dates set by people. */
export const onboardingRouter = Router({ mergeParams: true });

onboardingRouter.use(requireAuth, requireInstitutionAccess());

async function load(id: string): Promise<InstitutionDoc> {
  const doc = await Institution.findById(id);
  if (!doc) throw notFound('Institution not found');
  return doc;
}

onboardingRouter.get('/', requirePermission('institution.view'), async (req, res) => {
  const doc = await load(objectIdParam(req, 'institutionId'));
  res.json({ onboarding: await loadOnboarding(doc) });
});

onboardingRouter.patch(
  '/steps/:step',
  requirePermission('institution.manage'),
  async (req, res) => {
    const doc = await load(objectIdParam(req, 'institutionId'));
    const input = parse(updateChecklistStepSchema, req.body);
    res.json({ onboarding: await updateStep(doc, String(req.params.step), input, req.user!) });
  },
);

/** The simulated end-to-end check (EDMO). */
onboardingRouter.post('/check', requirePermission('institution.goLive'), async (req, res) => {
  const doc = await load(objectIdParam(req, 'institutionId'));
  res.json({ onboarding: await runGoLiveCheck(doc, req.user!) });
});

onboardingRouter.post('/go-live', requirePermission('institution.goLive'), async (req, res) => {
  const doc = await load(objectIdParam(req, 'institutionId'));
  res.json({ onboarding: await goLive(doc, req.user!) });
});
