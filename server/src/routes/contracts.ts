import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { contractInputSchema } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { HttpError, badRequest, notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { Contract, toContractDto } from '../models/Contract.js';
import { amendContract, attachSow, createContract, listContracts } from '../services/contracts.js';
import { storage, UPLOAD_TMP_DIR } from '../storage/StorageService.js';

/** Contracts (SOWs) with their versions. EDMO staff enter them; the client reads them. */
export const contractsRouter = Router({ mergeParams: true });

contractsRouter.use(requireAuth, requireInstitutionAccess());

const sowUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_TMP_DIR),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.pdf`),
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype !== 'application/pdf' && !file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(new HttpError(415, 'unsupported_type', 'Upload the SOW as a PDF'));
      return;
    }
    cb(null, true);
  },
});

async function loadContract(institutionId: string, contractId: string) {
  const doc = await Contract.findOne({ _id: contractId, institutionId });
  if (!doc) throw notFound('Contract not found');
  return doc;
}

contractsRouter.get('/', requirePermission('billing.view'), async (req, res) => {
  const docs = await listContracts(objectIdParam(req, 'institutionId'));
  res.json({ items: docs.map(toContractDto) });
});

contractsRouter.post('/', requirePermission('contracts.manage'), async (req, res) => {
  const input = parse(contractInputSchema, req.body);
  const doc = await createContract(objectIdParam(req, 'institutionId'), input, req.user!);
  res.status(201).json({ contract: toContractDto(doc) });
});

contractsRouter.post(
  '/:contractId/amend',
  requirePermission('contracts.manage'),
  async (req, res) => {
    const previous = await loadContract(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'contractId'),
    );
    const input = parse(contractInputSchema, { ...req.body, sowReference: previous.sowReference });
    const doc = await amendContract(previous, input, req.user!);
    res.status(201).json({ contract: toContractDto(doc) });
  },
);

contractsRouter.post(
  '/:contractId/sow',
  requirePermission('contracts.manage'),
  sowUpload.single('file'),
  async (req, res) => {
    const doc = await loadContract(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'contractId'),
    );
    const file = req.file;
    if (!file) throw badRequest('Attach the SOW PDF in the "file" field');
    const header = Buffer.alloc(5);
    const fd = await fs.promises.open(file.path, 'r');
    try {
      await fd.read(header, 0, 5, 0);
    } finally {
      await fd.close();
    }
    if (header.toString('latin1') !== '%PDF-') {
      await fs.promises.rm(file.path, { force: true });
      throw new HttpError(415, 'unsupported_type', 'That file is not a PDF');
    }
    await attachSow(
      doc,
      {
        path: file.path,
        filename: file.originalname.replace(/[\\/]/g, '_').slice(0, 200),
        sizeBytes: file.size,
      },
      req.user!,
    );
    res.json({ contract: toContractDto(doc) });
  },
);

contractsRouter.get('/:contractId/sow', requirePermission('billing.view'), async (req, res) => {
  const doc = await loadContract(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'contractId'),
  );
  if (!doc.sowFile) throw notFound('No SOW file uploaded');
  const local = storage.localPath(doc.sowFile.storageKey);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${doc.sowFile.filename}"`);
  if (local) {
    res.sendFile(local);
    return;
  }
  storage.createReadStream(doc.sowFile.storageKey).pipe(res);
});
