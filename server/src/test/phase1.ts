import http from 'node:http';
import request from 'supertest';
import type { Express } from 'express';
import { ensureDefaultProducts } from '../services/productCatalog.js';
import { Product, type ProductDoc } from '../models/Product.js';
import { verifyWebhookSignature } from '../services/webhooks.js';

/** The catalog, keyed by product key. */
export async function seedProducts(): Promise<Map<string, ProductDoc>> {
  const docs = await ensureDefaultProducts();
  return new Map(docs.map((d) => [d.key, d]));
}

const year = new Date().getUTCFullYear();
export const TERM = { startDate: `${year}-01-01`, endDate: `${year + 1}-12-31` };

export interface TestLine {
  productId: string;
  contractedVolume: number;
  ratePerUnit: number;
  overageRate?: number;
  subFeatures: string[];
}

export function lineFor(product: ProductDoc, volume = 1000, subFeatures: string[] = []): TestLine {
  return {
    productId: product._id.toString(),
    contractedVolume: volume,
    ratePerUnit: 4,
    subFeatures,
  };
}

/** Enters a contract through the API and returns it. */
export async function enterContract(
  app: Express,
  cookie: string,
  institutionId: string,
  lines: TestLine[],
  sowReference = 'SOW-1',
) {
  const res = await request(app)
    .post(`/api/institutions/${institutionId}/contracts`)
    .set('Cookie', cookie)
    .send({ sowReference, ...TERM, lines });
  if (res.status !== 201)
    throw new Error(`Contract failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.contract as { id: string; lines: { id: string; productId: string }[] };
}

export interface ReceivedWebhook {
  event: string;
  data: Record<string, unknown>;
  signatureOk: boolean;
}

/** A webhook receiver that plays a product: records every signed POST it gets. */
export async function startWebhookReceiver(secretFor: (productKey: string) => string | null) {
  const received: ReceivedWebhook[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
    req.on('end', () => {
      const key = (req.url ?? '').split('/').pop() ?? '';
      const body = JSON.parse(raw) as { event: string; data: Record<string, unknown> };
      const secret = secretFor(key);
      received.push({
        event: body.event,
        data: body.data,
        signatureOk: secret
          ? verifyWebhookSignature(secret, raw, req.headers['x-edmo-signature'] as string)
          : false,
      });
      res.writeHead(202).end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: (productKey: string) => `http://127.0.0.1:${port}/webhooks/${productKey}`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Points a product's webhook at the receiver and gives it a secret. */
export async function pointWebhook(
  product: ProductDoc,
  url: string,
  secret = 'test-secret',
): Promise<void> {
  await Product.updateOne(
    { _id: product._id },
    { $set: { webhookUrl: url, webhookSecret: secret } },
  );
}
