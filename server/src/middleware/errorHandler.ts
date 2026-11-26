import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { UPLOAD_LIMITS, type ApiErrorBody } from '@tce/shared';
import { HttpError } from '../lib/httpError.js';
import { logger } from '../lib/logger.js';
import { isProd } from '../config/env.js';

export const notFoundHandler: RequestHandler = (_req, res) => {
  const body: ApiErrorBody = { error: { code: 'not_found', message: 'Route not found' } };
  res.status(404).json(body);
};

interface MongoServerErrorLike {
  code?: number;
  keyValue?: Record<string, unknown>;
}

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  if (err instanceof HttpError) {
    const body: ApiErrorBody = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.issues ? { issues: err.issues } : {}),
      },
    };
    if (err.headers) res.set(err.headers);
    res.status(err.status).json(body);
    return;
  }

  if (err instanceof multer.MulterError) {
    const messages: Record<string, string> = {
      LIMIT_FILE_SIZE: `A file is larger than the ${UPLOAD_LIMITS.maxFileBytes / 1024 / 1024} MB limit`,
      LIMIT_FILE_COUNT: `Upload at most ${UPLOAD_LIMITS.maxFilesPerUpload} files at a time`,
      LIMIT_UNEXPECTED_FILE: 'Send files in the "files" field',
    };
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
      error: { code: 'upload_rejected', message: messages[err.code] ?? err.message },
    });
    return;
  }

  // body-parser: malformed JSON
  if (
    typeof err === 'object' &&
    err !== null &&
    (err as { type?: string }).type === 'entity.parse.failed'
  ) {
    res
      .status(400)
      .json({ error: { code: 'bad_json', message: 'Request body is not valid JSON' } });
    return;
  }

  // Mongo duplicate key
  const mongoErr = err as MongoServerErrorLike;
  if (mongoErr?.code === 11000) {
    const field = Object.keys(mongoErr.keyValue ?? {})[0] ?? 'value';
    res.status(409).json({
      error: { code: 'conflict', message: `That ${field} is already in use` },
    });
    return;
  }

  logger.error({ err, path: req.path, method: req.method }, 'Unhandled error');
  res.status(500).json({
    error: {
      code: 'internal_error',
      message: isProd ? 'Something went wrong' : err instanceof Error ? err.message : String(err),
    },
  });
};
