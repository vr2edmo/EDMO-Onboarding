import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApiKey } from '../models/ApiKey.js';
import { Product } from '../models/Product.js';
import { env } from '../config/env.js';
import { STUB_KEYS_FILE, type StubKeysFile } from '../stub-product/index.js';
import { createApiKey, hashApiKey } from './apiKeys.js';

const STUB_KEY_NAME = 'Stub product service';

/**
 * Gives every product a webhook pointing at the stub, a webhook secret, and an API key the
 * stub can use, and writes the secrets to the keys file the stub reads. A key that is still
 * valid is kept; a missing or revoked one is replaced. Development only.
 */
export async function ensureStubProductKeys(): Promise<StubKeysFile> {
  let existing: StubKeysFile | null = null;
  if (fs.existsSync(STUB_KEYS_FILE)) {
    try {
      existing = JSON.parse(fs.readFileSync(STUB_KEYS_FILE, 'utf8')) as StubKeysFile;
    } catch {
      existing = null;
    }
  }
  const file: StubKeysFile = { writtenAt: new Date().toISOString(), products: [] };
  for (const product of await Product.find({ active: true }).sort({ sortOrder: 1 })) {
    let changed = false;
    if (!product.webhookUrl) {
      product.webhookUrl = `${env.STUB_PRODUCT_URL}/webhooks/${product.key}`;
      changed = true;
    }
    if (!product.provisioningUrl) {
      product.provisioningUrl = `${env.STUB_PRODUCT_URL}/provisioning/${product.key}`;
      changed = true;
    }
    if (!product.intakeUrl) {
      product.intakeUrl = `${env.STUB_PRODUCT_URL}/intake/${product.key}`;
      changed = true;
    }
    if (!product.webhookSecret) {
      product.webhookSecret = randomBytes(24).toString('hex');
      changed = true;
    }
    if (changed) await product.save();

    const previous = existing?.products.find((p) => p.key === product.key);
    let apiKey = previous?.apiKey ?? null;
    if (apiKey) {
      const valid = await ApiKey.exists({
        hash: hashApiKey(apiKey),
        revokedAt: null,
        productId: product._id,
      });
      if (!valid) apiKey = null;
    }
    if (!apiKey) {
      await ApiKey.updateMany(
        { productId: product._id, name: STUB_KEY_NAME, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      );
      apiKey = (await createApiKey(product, STUB_KEY_NAME, null)).secret;
    }
    file.products.push({
      key: product.key,
      name: product.name,
      apiKey,
      webhookSecret: product.webhookSecret!,
    });
  }
  fs.mkdirSync(path.dirname(STUB_KEYS_FILE), { recursive: true });
  fs.writeFileSync(STUB_KEYS_FILE, JSON.stringify(file, null, 2));
  return file;
}
