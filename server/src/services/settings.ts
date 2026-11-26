import { randomBytes } from 'node:crypto';
import type { ConsoleSettings, SettingsInput } from '@tce/shared';
import { Settings, type SettingsDoc } from '../models/Settings.js';

const GLOBAL = 'global';

export async function loadSettings(): Promise<SettingsDoc> {
  const existing = await Settings.findById(GLOBAL);
  if (existing) return existing;
  return Settings.create({
    _id: GLOBAL,
    requestsCrmWebhook: { enabled: false, url: null, secret: randomBytes(24).toString('hex') },
  });
}

export function toSettingsDto(doc: SettingsDoc): ConsoleSettings {
  return {
    requestsCrmWebhook: {
      enabled: doc.requestsCrmWebhook.enabled,
      url: doc.requestsCrmWebhook.url ?? null,
    },
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : null,
  };
}

export async function updateSettings(input: SettingsInput): Promise<SettingsDoc> {
  const doc = await loadSettings();
  doc.requestsCrmWebhook.enabled = input.requestsCrmWebhook.enabled;
  doc.requestsCrmWebhook.url = input.requestsCrmWebhook.url;
  await doc.save();
  return doc;
}
