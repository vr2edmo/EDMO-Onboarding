import { Schema, model, type HydratedDocument } from 'mongoose';

/** Global console settings: one document, `_id: 'global'`. */
export interface SettingsFields {
  _id: string;
  requestsCrmWebhook: { enabled: boolean; url: string | null; secret: string | null };
  updatedAt: Date;
}

export type SettingsDoc = HydratedDocument<SettingsFields>;

const settingsSchema = new Schema<SettingsFields>(
  {
    _id: { type: String, required: true },
    requestsCrmWebhook: {
      enabled: { type: Boolean, default: false },
      url: { type: String, default: null },
      secret: { type: String, default: null },
    },
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: 'settings' },
);

export const Settings = model<SettingsFields>('Settings', settingsSchema);
