import { Types } from 'mongoose';
import type { ContractInput } from '@tce/shared';
import { Contract, type ContractDoc, type ContractLineFields } from '../models/Contract.js';
import { Product, type ProductDoc } from '../models/Product.js';
import { Subscription, type SubscriptionDoc } from '../models/Subscription.js';
import { badRequest, conflict } from '../lib/httpError.js';
import { storage } from '../storage/StorageService.js';
import { logAudit, type Actor } from './audit.js';
import { pushEntitlement } from './entitlements.js';
import { listProducts } from './productCatalog.js';

const parseDay = (s: string) => new Date(`${s}T00:00:00.000Z`);

export async function listContracts(institutionId: string): Promise<ContractDoc[]> {
  return Contract.find({ institutionId }).sort({ sowReference: 1, version: -1 });
}

export async function currentContracts(
  institutionId: Types.ObjectId | string,
): Promise<ContractDoc[]> {
  return Contract.find({ institutionId, status: 'current' }).sort({ startDate: -1 });
}

/** Turns line input into stored lines, copying product names and filling the defaults. */
async function buildLines(input: ContractInput): Promise<ContractLineFields[]> {
  const products = await Product.find({ _id: { $in: input.lines.map((l) => l.productId) } });
  const byId = new Map(products.map((p) => [p._id.toString(), p]));
  return input.lines.map((l) => {
    const product = byId.get(l.productId);
    if (!product) throw badRequest('One of the products does not exist');
    const known = new Set(product.subFeatures.map((f) => f.key));
    for (const key of l.subFeatures) {
      if (!known.has(key)) throw badRequest(`${product.name} has no sub-feature "${key}"`);
    }
    const startDate = parseDay(l.startDate ?? input.startDate);
    const endDate = parseDay(l.endDate ?? input.endDate);
    if (endDate <= startDate) throw badRequest(`${product.name}: the line ends before it starts`);
    return {
      _id: new Types.ObjectId(),
      productId: product._id,
      productKey: product.key,
      productName: product.name,
      billableUnit: l.billableUnit ?? product.billableUnit,
      contractedVolume: l.contractedVolume,
      ratePerUnit: l.ratePerUnit,
      overageRate: l.overageRate ?? l.ratePerUnit,
      startDate,
      endDate,
      subFeatures: [...new Set(l.subFeatures)],
      notes: l.notes ?? null,
    };
  });
}

function summary(doc: ContractDoc) {
  return {
    sowReference: doc.sowReference,
    version: doc.version,
    startDate: doc.startDate.toISOString().slice(0, 10),
    endDate: doc.endDate.toISOString().slice(0, 10),
    lines: doc.lines.map((l) => ({
      product: l.productName,
      contractedVolume: l.contractedVolume,
      ratePerUnit: l.ratePerUnit,
      overageRate: l.overageRate,
      subFeatures: l.subFeatures,
    })),
  };
}

/** A new SOW: version 1, current. */
export async function createContract(
  institutionId: string,
  input: ContractInput,
  actor: Actor,
): Promise<ContractDoc> {
  if (await Contract.exists({ institutionId, sowReference: input.sowReference })) {
    throw conflict(
      `A contract with SOW reference "${input.sowReference}" already exists; amend it instead`,
    );
  }
  const doc = await Contract.create({
    institutionId: new Types.ObjectId(institutionId),
    sowReference: input.sowReference,
    version: 1,
    status: 'current',
    startDate: parseDay(input.startDate),
    endDate: parseDay(input.endDate),
    notes: input.notes,
    amendmentNote: null,
    lines: await buildLines(input),
    createdBy: new Types.ObjectId(actor.id),
    createdByName: actor.name,
  });
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'contract_create',
    target: { type: 'contract', id: doc._id, label: doc.sowReference },
    after: summary(doc),
  });
  await syncSubscriptions(institutionId, actor);
  return doc;
}

/** An amendment: the next version of the same SOW; the previous version is kept, superseded. */
export async function amendContract(
  previous: ContractDoc,
  input: ContractInput,
  actor: Actor,
): Promise<ContractDoc> {
  if (previous.status !== 'current') {
    throw conflict('Only the current version of a contract can be amended');
  }
  const doc = await Contract.create({
    institutionId: previous.institutionId,
    sowReference: previous.sowReference,
    version: previous.version + 1,
    status: 'current',
    startDate: parseDay(input.startDate),
    endDate: parseDay(input.endDate),
    notes: input.notes,
    amendmentNote: input.amendmentNote,
    sowFile: previous.sowFile,
    lines: await buildLines({ ...input, sowReference: previous.sowReference }),
    supersedes: previous._id,
    createdBy: new Types.ObjectId(actor.id),
    createdByName: actor.name,
  });
  previous.status = 'superseded';
  await previous.save();
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'contract_amend',
    target: { type: 'contract', id: doc._id, label: `${doc.sowReference} v${doc.version}` },
    before: summary(previous),
    after: { ...summary(doc), amendmentNote: doc.amendmentNote },
  });
  await syncSubscriptions(doc.institutionId.toString(), actor);
  return doc;
}

export function sowStorageKey(institutionId: string, contractId: string): string {
  return `institutions/${institutionId}/contracts/${contractId}/sow.pdf`;
}

/** Stores the uploaded SOW PDF with the contract (every later version inherits the reference). */
export async function attachSow(
  doc: ContractDoc,
  file: { path: string; filename: string; sizeBytes: number },
  actor: Actor,
): Promise<ContractDoc> {
  const key = sowStorageKey(doc.institutionId.toString(), doc._id.toString());
  await storage.importFile(key, file.path);
  doc.sowFile = {
    filename: file.filename,
    sizeBytes: file.sizeBytes,
    storageKey: key,
    uploadedAt: new Date(),
  };
  await doc.save();
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'contract_amend',
    target: { type: 'contract', id: doc._id, label: `${doc.sowReference} v${doc.version}` },
    after: { sowFile: file.filename },
  });
  return doc;
}

/** The current line covering a product today, if any, across the institution's current contracts. */
export function coveringLine(
  contracts: ContractDoc[],
  productId: Types.ObjectId,
  today = new Date(),
): { contract: ContractDoc; line: ContractLineFields } | null {
  for (const contract of contracts) {
    const line = contract.lines.find(
      (l) => l.productId.equals(productId) && l.endDate >= today && l.startDate <= today,
    );
    if (line) return { contract, line };
  }
  // A line that has not started yet still counts as contracted (the client sees it coming).
  for (const contract of contracts) {
    const line = contract.lines.find((l) => l.productId.equals(productId) && l.endDate >= today);
    if (line) return { contract, line };
  }
  return null;
}

/**
 * Makes subscriptions follow the contract: a product with a current line is enabled when it
 * was not contracted before (and keeps its on/off otherwise); a product whose line is gone
 * ends. Every change is pushed to the product. The contract is the single source of truth.
 */
export async function syncSubscriptions(
  institutionId: string,
  actor: Actor,
): Promise<SubscriptionDoc[]> {
  const contracts = await currentContracts(institutionId);
  const products = await listProducts({ activeOnly: false });
  const subs = await Subscription.find({ institutionId });
  const subByProduct = new Map(subs.map((s) => [s.productId.toString(), s]));
  const changed: { product: ProductDoc; sub: SubscriptionDoc }[] = [];
  const now = new Date();

  for (const product of products) {
    const covering = coveringLine(contracts, product._id);
    const sub = subByProduct.get(product._id.toString());
    if (covering) {
      const { contract, line } = covering;
      if (!sub) {
        const created = await Subscription.create({
          institutionId: new Types.ObjectId(institutionId),
          productId: product._id,
          status: 'active',
          contractId: contract._id,
          contractLineId: line._id,
          enabledSubFeatures: [...line.subFeatures],
          changedBy: new Types.ObjectId(actor.id),
          changedByName: actor.name,
          changedAt: now,
          lastReason: 'Enabled by contract',
        });
        changed.push({ product, sub: created });
        continue;
      }
      const wasContracted = sub.status === 'active' || sub.status === 'paused';
      const sameLine = sub.contractLineId?.equals(line._id) ?? false;
      if (!wasContracted) {
        sub.status = 'active';
        sub.enabledSubFeatures = [...line.subFeatures];
        sub.changedBy = new Types.ObjectId(actor.id);
        sub.changedByName = actor.name;
        sub.changedAt = now;
        sub.lastReason = 'Enabled by contract';
      } else {
        sub.enabledSubFeatures = sub.enabledSubFeatures.filter((k) => line.subFeatures.includes(k));
      }
      sub.contractId = contract._id;
      sub.contractLineId = line._id;
      if (!wasContracted || !sameLine || sub.isModified('enabledSubFeatures')) {
        await sub.save();
        changed.push({ product, sub });
      }
    } else if (sub && (sub.status === 'active' || sub.status === 'paused')) {
      sub.status = 'ended';
      sub.contractId = null;
      sub.contractLineId = null;
      sub.changedBy = new Types.ObjectId(actor.id);
      sub.changedByName = actor.name;
      sub.changedAt = now;
      sub.lastReason = 'Removed from contract';
      await sub.save();
      changed.push({ product, sub });
    }
  }

  for (const c of changed) await pushEntitlement(c.product, c.sub);
  return changed.map((c) => c.sub);
}
