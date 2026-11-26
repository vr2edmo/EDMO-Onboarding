import type { RequestHandler } from 'express';
import { authenticateApiKey } from '../services/apiKeys.js';
import { HttpError } from '../lib/httpError.js';

/**
 * Product authentication for the /api/v1 APIs: `Authorization: Bearer <product api key>`.
 * Sets `req.product`; the key decides which product's data the request may see.
 */
export const requireApiKey: RequestHandler = async (req, _res, next) => {
  const header = req.get('authorization') ?? '';
  const [scheme, secret] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !secret) {
    next(new HttpError(401, 'api_key_required', 'Send the product API key as a Bearer token'));
    return;
  }
  const auth = await authenticateApiKey(secret.trim());
  if (!auth) {
    next(new HttpError(401, 'api_key_invalid', 'The API key is unknown or revoked'));
    return;
  }
  req.product = auth.product;
  next();
};
