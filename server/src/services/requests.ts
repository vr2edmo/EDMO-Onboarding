import { Types, type QueryFilter } from 'mongoose';
import {
  REQUEST_OPEN_STATUSES,
  REQUEST_STATUS_LABELS,
  REQUEST_TYPE_LABELS,
  type CreateRequestInput,
  type PublicUser,
  type UpdateRequestInput,
} from '@tce/shared';
import { Product } from '../models/Product.js';
import {
  ProductRequestModel,
  type ProductRequestDoc,
  type ProductRequestFields,
} from '../models/ProductRequest.js';
import type { InstitutionDoc } from '../models/Institution.js';
import { badRequest, notFound } from '../lib/httpError.js';
import { logAudit } from './audit.js';
import { notifyAssignedAdmins, notifyClientAdmins } from './notifications.js';
import { loadSettings } from './settings.js';
import { postSignedWebhook } from './webhooks.js';
import { logger } from '../lib/logger.js';

function label(doc: ProductRequestDoc): string {
  const what = doc.productName
    ? `${REQUEST_TYPE_LABELS[doc.type]}: ${doc.productName}`
    : REQUEST_TYPE_LABELS[doc.type];
  return doc.subFeatureKey ? `${what} (${doc.subFeatureKey})` : what;
}

export async function createRequest(
  institution: InstitutionDoc,
  input: CreateRequestInput,
  actor: PublicUser,
): Promise<ProductRequestDoc> {
  let productName: string | null = null;
  if (input.productId) {
    const product = await Product.findById(input.productId);
    if (!product) throw badRequest('That product does not exist');
    productName = product.name;
    if (input.subFeatureKey && !product.subFeatures.some((f) => f.key === input.subFeatureKey)) {
      throw badRequest(`${product.name} has no sub-feature "${input.subFeatureKey}"`);
    }
  }
  const now = new Date();
  const doc = await ProductRequestModel.create({
    institutionId: institution._id,
    institutionName: institution.name,
    type: input.type,
    productId: input.productId ? new Types.ObjectId(input.productId) : null,
    productName,
    subFeatureKey: input.subFeatureKey,
    quantity: input.quantity,
    notes: input.notes,
    status: 'submitted',
    history: [
      {
        status: 'submitted',
        comment: null,
        byId: new Types.ObjectId(actor.id),
        byName: actor.name,
        byRole: actor.role,
        at: now,
      },
    ],
    createdBy: new Types.ObjectId(actor.id),
    createdByName: actor.name,
  });
  await logAudit(actor, {
    institutionId: institution._id,
    action: 'request_create',
    target: { type: 'request', id: doc._id, label: label(doc) },
    after: { type: doc.type, product: productName, quantity: doc.quantity, notes: doc.notes },
  });
  await notifyAssignedAdmins(institution._id, {
    kind: 'request_create',
    title: `New request from ${institution.name}`,
    body: `${actor.name} asked for ${label(doc)}.`,
    href: `/requests?institutionId=${institution._id.toString()}`,
  });
  await forwardToCrm(doc);
  return doc;
}

/** EDMO moves the request along; the comment goes to the client. */
export async function updateRequest(
  doc: ProductRequestDoc,
  input: UpdateRequestInput,
  actor: PublicUser,
): Promise<ProductRequestDoc> {
  if (input.status === doc.status && !input.comment) {
    throw badRequest('Pick a new status or add a comment');
  }
  const before = doc.status;
  doc.status = input.status;
  doc.history.push({
    status: input.status,
    comment: input.comment || null,
    byId: new Types.ObjectId(actor.id),
    byName: actor.name,
    byRole: actor.role,
    at: new Date(),
  });
  await doc.save();
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'request_update',
    target: { type: 'request', id: doc._id, label: label(doc) },
    before: { status: before },
    after: { status: doc.status, comment: input.comment || null },
  });
  await notifyClientAdmins(doc.institutionId, {
    kind: 'request_update',
    title: `Request ${REQUEST_STATUS_LABELS[doc.status].toLowerCase()}: ${label(doc)}`,
    body: input.comment || `EDMO set the status to ${REQUEST_STATUS_LABELS[doc.status]}.`,
    href: `/w/${doc.institutionId.toString()}/requests?request=${doc._id.toString()}`,
  });
  return doc;
}

export async function loadRequest(id: string): Promise<ProductRequestDoc> {
  const doc = await ProductRequestModel.findById(id);
  if (!doc) throw notFound('Request not found');
  return doc;
}

/** The inbox: requests across the institutions this staff member may see. */
export async function listRequestsForStaff(
  user: PublicUser,
  query: { status?: string; open?: string; institutionId?: string },
): Promise<ProductRequestDoc[]> {
  const filter: QueryFilter<ProductRequestFields> = {};
  if (user.role === 'admin') {
    filter.institutionId = { $in: user.assignedInstitutionIds.map((id) => new Types.ObjectId(id)) };
  }
  if (query.institutionId) filter.institutionId = new Types.ObjectId(query.institutionId);
  if (query.status) filter.status = query.status as ProductRequestFields['status'];
  else if (query.open) filter.status = { $in: [...REQUEST_OPEN_STATUSES] };
  return ProductRequestModel.find(filter).sort({ createdAt: -1 }).limit(500);
}

/**
 * The CRM hook: off by default. When a Super Admin enables it with a URL, every new request
 * is POSTed there as a signed webhook so EDMO's CRM can pick it up.
 */
async function forwardToCrm(doc: ProductRequestDoc): Promise<void> {
  const settings = await loadSettings();
  const hook = settings.requestsCrmWebhook;
  if (!hook.enabled || !hook.url) return;
  const result = await postSignedWebhook(hook.url, hook.secret, 'request.created', {
    requestId: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    institutionName: doc.institutionName,
    type: doc.type,
    product: doc.productName,
    subFeatureKey: doc.subFeatureKey,
    quantity: doc.quantity,
    notes: doc.notes,
    createdBy: doc.createdByName,
    createdAt: doc.createdAt.toISOString(),
  });
  if (result.status !== 'delivered') {
    logger.warn({ requestId: doc._id.toString(), result }, 'Request was not forwarded to the CRM');
  }
}
