import { Router } from 'express';
import { requireAuth } from '../auth/middleware.js';
import { objectIdParam } from '../lib/validate.js';
import { Notification, toNotificationDto } from '../models/Notification.js';

/** The signed-in user's in-app notifications. */
export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req, res) => {
  const docs = await Notification.find({ userId: req.user!.id }).sort({ createdAt: -1 }).limit(50);
  const unread = await Notification.countDocuments({ userId: req.user!.id, readAt: null });
  res.json({ items: docs.map(toNotificationDto), unread });
});

notificationsRouter.post('/read-all', async (req, res) => {
  await Notification.updateMany(
    { userId: req.user!.id, readAt: null },
    { $set: { readAt: new Date() } },
  );
  res.status(204).end();
});

notificationsRouter.post('/:notificationId/read', async (req, res) => {
  await Notification.updateOne(
    { _id: objectIdParam(req, 'notificationId'), userId: req.user!.id, readAt: null },
    { $set: { readAt: new Date() } },
  );
  res.status(204).end();
});
