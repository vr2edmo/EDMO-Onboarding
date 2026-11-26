import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Schema, model } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * Where credentials live. Write-only from the API's point of view: callers store a value and
 * later ask for it when a connector runs; nothing ever returns it to a client. The local
 * implementation encrypts into MongoDB with AES-256-GCM under SECRETS_KEY; a GCP Secret
 * Manager or KMS implementation needs the same three methods.
 */
export interface SecretStore {
  put(key: string, plaintext: string): Promise<void>;
  get(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
}

interface SecretFields {
  _id: string;
  iv: string;
  tag: string;
  ciphertext: string;
  setAt: Date;
}

const secretSchema = new Schema<SecretFields>(
  {
    _id: { type: String, required: true },
    iv: { type: String, required: true },
    tag: { type: String, required: true },
    ciphertext: { type: String, required: true },
    setAt: { type: Date, required: true },
  },
  { collection: 'secrets', versionKey: false },
);

export const SecretModel = model<SecretFields>('Secret', secretSchema);

function loadKey(): Buffer {
  if (/^[0-9a-f]{64}$/i.test(env.SECRETS_KEY)) return Buffer.from(env.SECRETS_KEY, 'hex');
  // Development fallback: derive from the JWT secret so an older .env still works.
  if (env.NODE_ENV !== 'test') {
    logger.warn(
      'SECRETS_KEY is not set (64 hex characters); deriving a key from JWT_SECRET for development',
    );
  }
  return createHash('sha256').update(`secrets:${env.JWT_SECRET}`).digest();
}

export class EncryptedMongoSecretStore implements SecretStore {
  private readonly key = loadKey();

  async put(key: string, plaintext: string): Promise<void> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    await SecretModel.replaceOne(
      { _id: key },
      {
        _id: key,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        setAt: new Date(),
      },
      { upsert: true },
    );
  }

  async get(key: string): Promise<string | null> {
    const doc = await SecretModel.findById(key);
    if (!doc) return null;
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(doc.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(doc.tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(doc.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }

  async delete(key: string): Promise<void> {
    await SecretModel.deleteOne({ _id: key });
  }
}

export const secretStore: SecretStore = new EncryptedMongoSecretStore();

/** The store key for one connector credential. */
export function connectorSecretKey(connectorId: string, field: string): string {
  return `connector:${connectorId}:${field}`;
}
