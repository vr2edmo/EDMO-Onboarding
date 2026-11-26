import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { invoiceInputSchema, invoiceUpdateSchema } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { HttpError, notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import {
  createInvoice,
  listInvoices,
  loadInvoice,
  toInvoiceDto,
  updateInvoice,
} from '../services/invoices.js';
import { storage, UPLOAD_TMP_DIR } from '../storage/StorageService.js';

/** Invoices EDMO uploaded for an institution. Staff upload; the client reads. */
export const invoicesRouter = Router({ mergeParams: true });

invoicesRouter.use(requireAuth, requireInstitutionAccess());

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_TMP_DIR),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.pdf`),
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype !== 'application/pdf' && !file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(new HttpError(415, 'unsupported_type', 'Upload the invoice as a PDF'));
      return;
    }
    cb(null, true);
  },
});

async function isPdf(path: string): Promise<boolean> {
  const header = Buffer.alloc(5);
  const fd = await fs.promises.open(path, 'r');
  try {
    await fd.read(header, 0, 5, 0);
  } finally {
    await fd.close();
  }
  return header.toString('latin1') === '%PDF-';
}

invoicesRouter.get('/', requirePermission('billing.view'), async (req, res) => {
  const docs = await listInvoices(objectIdParam(req, 'institutionId'));
  res.json({ items: docs.map(toInvoiceDto) });
});

/** Multipart: the fields of invoiceInputSchema plus an optional "file" PDF. */
invoicesRouter.post(
  '/',
  requirePermission('invoices.manage'),
  upload.single('file'),
  async (req, res) => {
    const institutionId = objectIdParam(req, 'institutionId');
    const body = req.body as Record<string, unknown>;
    const input = parse(invoiceInputSchema, {
      ...body,
      amount: body.amount === undefined ? undefined : Number(body.amount),
      notes: body.notes === '' ? null : body.notes,
    });
    let file: { path: string; filename: string; sizeBytes: number } | null = null;
    if (req.file) {
      if (!(await isPdf(req.file.path))) {
        await fs.promises.rm(req.file.path, { force: true });
        throw new HttpError(415, 'unsupported_type', 'That file is not a PDF');
      }
      file = {
        path: req.file.path,
        filename: req.file.originalname.replace(/[\\/]/g, '_').slice(0, 200),
        sizeBytes: req.file.size,
      };
    }
    const doc = await createInvoice(institutionId, input, file, req.user!);
    res.status(201).json({ invoice: toInvoiceDto(doc) });
  },
);

invoicesRouter.patch('/:invoiceId', requirePermission('invoices.manage'), async (req, res) => {
  const doc = await loadInvoice(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'invoiceId'),
  );
  const input = parse(invoiceUpdateSchema, req.body);
  await updateInvoice(doc, input, req.user!);
  res.json({ invoice: toInvoiceDto(doc) });
});

invoicesRouter.get('/:invoiceId/file', requirePermission('billing.view'), async (req, res) => {
  const doc = await loadInvoice(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'invoiceId'),
  );
  if (!doc.file) throw notFound('No PDF for this invoice');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${doc.file.filename}"`);
  const local = storage.localPath(doc.file.storageKey);
  if (local) {
    res.sendFile(local);
    return;
  }
  storage.createReadStream(doc.file.storageKey).pipe(res);
});
