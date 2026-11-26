import { createHmac } from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export interface WebhookResult {
  status: 'delivered' | 'failed' | 'skipped';
  responseStatus: number | null;
  error: string | null;
}

/**
 * Signs and POSTs one JSON event. The signature is `sha256=<hmac of the raw body>` in
 * `X-EDMO-Signature`, so a receiver can verify the body came from the console. Failures are
 * returned, not thrown: a product being down must never block the console.
 */
export async function postSignedWebhook(
  url: string | null,
  secret: string | null,
  event: string,
  payload: unknown,
): Promise<WebhookResult> {
  if (!url) return { status: 'skipped', responseStatus: null, error: 'No webhook URL' };
  const body = JSON.stringify({ event, sentAt: new Date().toISOString(), data: payload });
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-EDMO-Event': event,
  };
  if (secret) {
    headers['X-EDMO-Signature'] =
      `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { status: 'failed', responseStatus: res.status, error: `HTTP ${res.status}` };
    }
    return { status: 'delivered', responseStatus: res.status, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ url, event, err: message }, 'Webhook delivery failed');
    return { status: 'failed', responseStatus: null, error: message };
  }
}

/** Verifies a signature the way a receiver should (used by the stub product and tests). */
export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
): boolean {
  if (!header) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return expected.length === header.length && expected === header;
}

export interface SignedRequestResult {
  ok: boolean;
  status: number | null;
  body: unknown;
  error: string | null;
}

/**
 * A signed request to a product that expects an answer (provisioning). Same signature scheme
 * as the webhooks; failures are returned, not thrown.
 */
export async function signedRequest(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  secret: string | null,
  payload: unknown,
): Promise<SignedRequestResult> {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) {
    headers['X-EDMO-Signature'] =
      `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  }
  try {
    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok)
      return { ok: false, status: res.status, body: parsed, error: `HTTP ${res.status}` };
    return { ok: true, status: res.status, body: parsed, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ url, method, err: message }, 'Signed request failed');
    return { ok: false, status: null, body: null, error: message };
  }
}
