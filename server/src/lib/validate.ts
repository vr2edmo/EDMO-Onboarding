import type { Request } from 'express';
import type { ZodType } from 'zod';
import { Types } from 'mongoose';
import { HttpError, notFound } from './httpError.js';

/** Parse request data with a Zod schema; a failure becomes a 400 with field issues. */
export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({
      path: i.path.map(String).join('.'),
      message: i.message,
    }));
    throw new HttpError(400, 'validation_error', 'Check the highlighted fields', issues);
  }
  return result.data;
}

/** Read a route parameter that must be a valid MongoDB ObjectId. Anything else is a 404. */
export function objectIdParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== 'string' || !Types.ObjectId.isValid(value)) {
    throw notFound();
  }
  return value;
}
