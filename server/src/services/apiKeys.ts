import { createHash, randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { API_KEY_PREFIX, type ApiKeyCreated } from '@tce/shared';
import { ApiKey, toApiKeyDto, type ApiKeyDoc } from '../models/ApiKey.js';
import { Product, type ProductDoc } from '../models/Product.js';
import type { Actor } from './audit.js';

/** Product API keys: `edmo_<product>_<random>`, stored as a SHA-256 hash, shown once. */

export function hashApiKey(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export async function createApiKey(
  product: ProductDoc,
  name: string,
  actor: Actor | null,
): Promise<ApiKeyCreated> {
  const secret = `${API_KEY_PREFIX}${product.key}_${randomBytes(24).toString('base64url')}`;
  const doc = await ApiKey.create({
    productId: product._id,
    name,
    prefix: secret.slice(0, API_KEY_PREFIX.length + product.key.length + 5),
    hash: hashApiKey(secret),
    createdBy: actor ? new Types.ObjectId(actor.id) : null,
    createdByName: actor?.name ?? null,
  });
  return { key: toApiKeyDto(doc), secret };
}

export async function revokeApiKey(doc: ApiKeyDoc): Promise<ApiKeyDoc> {
  if (!doc.revokedAt) {
    doc.revokedAt = new Date();
    await doc.save();
  }
  return doc;
}

/** The product a bearer secret belongs to, or null when unknown or revoked. */
export async function authenticateApiKey(
  secret: string,
): Promise<{ product: ProductDoc; key: ApiKeyDoc } | null> {
  if (!secret.startsWith(API_KEY_PREFIX)) return null;
  const key = await ApiKey.findOne({ hash: hashApiKey(secret), revokedAt: null });
  if (!key) return null;
  const product = await Product.findById(key.productId);
  if (!product || !product.active) return null;
  // Touch at most once a minute so a busy product does not write on every call.
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
    await ApiKey.updateOne({ _id: key._id }, { $set: { lastUsedAt: new Date() } });
  }
  return { product, key };
}
