import { Types } from 'mongoose';
import type {
  CreateProductUserInput,
  ProductUser as ProductUserDto,
  UpdateProductUserInput,
} from '@tce/shared';
import { Product, type ProductDoc } from '../models/Product.js';
import { ProductUserModel, toProductUserDto, type ProductUserDoc } from '../models/ProductUser.js';
import { Subscription } from '../models/Subscription.js';
import { HttpError, conflict, notFound } from '../lib/httpError.js';
import { diffFields, logAudit, type Actor } from './audit.js';
import { signedRequest } from './webhooks.js';

/**
 * Standalone product users: accounts inside the product (registrars, processors) that the
 * Client Admin manages here. Every change is pushed to the product through its provisioning
 * endpoint (SCIM-like; see docs/openapi/provisioning.yaml); the sync outcome is kept on the
 * record so a failed push is visible and can be retried.
 */

/** The product must be subscribed in standalone mode; CRM-embedded users live in the CRM. */
export async function requireStandalone(
  institutionId: string,
  productId: string,
): Promise<ProductDoc> {
  const product = await Product.findById(productId);
  if (!product) throw notFound('Product not found');
  const sub = await Subscription.findOne({ institutionId, productId });
  if (!sub || (sub.status !== 'active' && sub.status !== 'paused')) {
    throw new HttpError(409, 'not_contracted', `${product.name} is not in the contract`);
  }
  if (sub.deploymentMode !== 'standalone') {
    throw new HttpError(
      409,
      'not_standalone',
      `${product.name} runs inside the CRM here; its users are managed in the CRM.`,
    );
  }
  return product;
}

function payload(doc: ProductUserDoc) {
  return {
    consoleUserId: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    email: doc.email,
    name: doc.name,
    roles: [...doc.roles],
    status: doc.status,
  };
}

/** Pushes the record's current state to the product and records the outcome. */
export async function syncProductUser(
  product: ProductDoc,
  doc: ProductUserDoc,
): Promise<ProductUserDoc> {
  if (!product.provisioningUrl) {
    doc.syncStatus = 'failed';
    doc.syncAt = new Date();
    doc.syncError = 'The product has no provisioning URL';
    await doc.save();
    return doc;
  }
  const base = product.provisioningUrl.replace(/\/$/, '');
  const result = doc.externalId
    ? await signedRequest(
        'PATCH',
        `${base}/users/${encodeURIComponent(doc.externalId)}`,
        product.webhookSecret,
        payload(doc),
      )
    : await signedRequest('POST', `${base}/users`, product.webhookSecret, payload(doc));
  doc.syncAt = new Date();
  if (result.ok) {
    const id = (result.body as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id) doc.externalId = id;
    doc.syncStatus = 'synced';
    doc.syncError = null;
  } else {
    doc.syncStatus = 'failed';
    doc.syncError = result.error ?? 'Unknown error';
  }
  await doc.save();
  return doc;
}

export async function listProductUsers(
  institutionId: string,
  productId: string,
): Promise<ProductUserDto[]> {
  const docs = await ProductUserModel.find({ institutionId, productId }).sort({
    status: 1,
    name: 1,
  });
  return docs.map(toProductUserDto);
}

export async function createProductUser(
  institutionId: string,
  productId: string,
  input: CreateProductUserInput,
  actor: Actor,
): Promise<ProductUserDto> {
  const product = await requireStandalone(institutionId, productId);
  if (await ProductUserModel.exists({ institutionId, productId, email: input.email })) {
    throw conflict(`${input.email} already has an account in ${product.name}`);
  }
  const doc = await ProductUserModel.create({
    institutionId: new Types.ObjectId(institutionId),
    productId: product._id,
    email: input.email,
    name: input.name,
    roles: [...new Set(input.roles)],
    status: 'active',
  });
  await logAudit(actor, {
    institutionId,
    action: 'product_user_create',
    target: { type: 'product_user', id: doc._id, label: `${product.name}: ${doc.email}` },
    after: { name: doc.name, roles: doc.roles },
  });
  await syncProductUser(product, doc);
  return toProductUserDto(doc);
}

async function load(
  institutionId: string,
  productId: string,
  userId: string,
): Promise<ProductUserDoc> {
  const doc = await ProductUserModel.findOne({ _id: userId, institutionId, productId });
  if (!doc) throw notFound('Product user not found');
  return doc;
}

export async function updateProductUser(
  institutionId: string,
  productId: string,
  userId: string,
  input: UpdateProductUserInput,
  actor: Actor,
): Promise<ProductUserDto> {
  const product = await requireStandalone(institutionId, productId);
  const doc = await load(institutionId, productId, userId);
  const before = { name: doc.name, roles: [...doc.roles] };
  if (input.name !== undefined) doc.name = input.name;
  if (input.roles !== undefined) doc.roles = [...new Set(input.roles)];
  const diff = diffFields(before, { name: doc.name, roles: [...doc.roles] });
  if (!diff) return toProductUserDto(doc);
  doc.syncStatus = 'pending';
  await doc.save();
  await logAudit(actor, {
    institutionId,
    action: 'product_user_update',
    target: { type: 'product_user', id: doc._id, label: `${product.name}: ${doc.email}` },
    before: diff.before,
    after: diff.after,
  });
  await syncProductUser(product, doc);
  return toProductUserDto(doc);
}

export async function setProductUserStatus(
  institutionId: string,
  productId: string,
  userId: string,
  status: 'active' | 'deactivated',
  actor: Actor,
): Promise<ProductUserDto> {
  const product = await requireStandalone(institutionId, productId);
  const doc = await load(institutionId, productId, userId);
  if (doc.status === status) return toProductUserDto(doc);
  const before = doc.status;
  doc.status = status;
  doc.syncStatus = 'pending';
  await doc.save();
  await logAudit(actor, {
    institutionId,
    action: 'product_user_update',
    target: { type: 'product_user', id: doc._id, label: `${product.name}: ${doc.email}` },
    before: { status: before },
    after: { status },
  });
  await syncProductUser(product, doc);
  return toProductUserDto(doc);
}

/** Retries the push for a record whose last sync failed. */
export async function retryProductUserSync(
  institutionId: string,
  productId: string,
  userId: string,
): Promise<ProductUserDto> {
  const product = await requireStandalone(institutionId, productId);
  const doc = await load(institutionId, productId, userId);
  await syncProductUser(product, doc);
  return toProductUserDto(doc);
}
