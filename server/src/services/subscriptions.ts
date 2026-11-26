import { Types } from 'mongoose';
import type { Subscription as SubscriptionDto, UpdateSubscriptionInput } from '@tce/shared';
import { toContractLineDto, type ContractDoc } from '../models/Contract.js';
import { Product, toProductDto, type ProductDoc } from '../models/Product.js';
import { Subscription, type SubscriptionDoc } from '../models/Subscription.js';
import { HttpError, badRequest, notFound } from '../lib/httpError.js';
import { diffFields, logAudit, type Actor } from './audit.js';
import { coveringLine, currentContracts } from './contracts.js';
import { pushEntitlement } from './entitlements.js';
import { notifyAssignedAdmins } from './notifications.js';
import { listProducts } from './productCatalog.js';

/** 409 with a code the client turns into "Request it instead". */
const notContracted = (what: string) =>
  new HttpError(
    409,
    'not_contracted',
    `${what} is not in the contract. Request it from EDMO instead.`,
  );

function toDto(
  institutionId: string,
  product: ProductDoc,
  sub: SubscriptionDoc | null,
  contracts: ContractDoc[],
): SubscriptionDto {
  const covering = coveringLine(contracts, product._id);
  const line = covering ? toContractLineDto(covering.line) : null;
  return {
    id: sub ? sub._id.toString() : null,
    institutionId,
    product: toProductDto(product),
    status: sub?.status ?? 'not_contracted',
    contracted: covering !== null,
    contractLine: line,
    contractId: covering ? covering.contract._id.toString() : null,
    deploymentMode: sub?.deploymentMode ?? null,
    crmName: sub?.crmName ?? null,
    enabledSubFeatures: sub ? [...sub.enabledSubFeatures] : [],
    contractedSubFeatures: line ? line.subFeatures : [],
    changedBy:
      sub?.changedBy && sub.changedByName
        ? { id: sub.changedBy.toString(), name: sub.changedByName }
        : null,
    changedAt: sub?.changedAt ? sub.changedAt.toISOString() : null,
    lastReason: sub?.lastReason ?? null,
  };
}

/** One entry per active product (plus inactive products the institution still holds). */
export async function listSubscriptions(institutionId: string): Promise<SubscriptionDto[]> {
  const [products, subs, contracts] = await Promise.all([
    listProducts({ activeOnly: false }),
    Subscription.find({ institutionId }),
    currentContracts(institutionId),
  ]);
  const subByProduct = new Map(subs.map((s) => [s.productId.toString(), s]));
  return products
    .filter((p) => p.active || subByProduct.has(p._id.toString()))
    .map((p) => toDto(institutionId, p, subByProduct.get(p._id.toString()) ?? null, contracts));
}

export async function getSubscription(
  institutionId: string,
  productId: string,
): Promise<SubscriptionDto> {
  const product = await Product.findById(productId);
  if (!product) throw notFound('Product not found');
  const [sub, contracts] = await Promise.all([
    Subscription.findOne({ institutionId, productId }),
    currentContracts(institutionId),
  ]);
  return toDto(institutionId, product, sub, contracts);
}

async function loadPair(institutionId: string, productId: string) {
  const product = await Product.findById(productId);
  if (!product) throw notFound('Product not found');
  const sub = await Subscription.findOne({ institutionId, productId });
  return { product, sub };
}

/** "Turn on": only for a product the contract covers and that is currently off. */
export async function enableProduct(
  institutionId: string,
  productId: string,
  actor: Actor,
): Promise<SubscriptionDto> {
  const { product, sub } = await loadPair(institutionId, productId);
  if (!sub || sub.status === 'not_contracted' || sub.status === 'ended') {
    throw notContracted(product.name);
  }
  if (sub.status === 'active') return getSubscription(institutionId, productId);
  sub.status = 'active';
  sub.changedBy = new Types.ObjectId(actor.id);
  sub.changedByName = actor.name;
  sub.changedAt = new Date();
  sub.lastReason = null;
  await sub.save();
  await logAudit(actor, {
    institutionId,
    action: 'product_enable',
    target: { type: 'subscription', id: sub._id, label: product.name },
    before: { status: 'paused' },
    after: { status: 'active' },
  });
  await notifyAssignedAdmins(institutionId, {
    kind: 'product_enable',
    title: `${product.name} turned on`,
    body: `${actor.name} turned ${product.name} on.`,
    href: `/w/${institutionId}/products`,
  });
  await pushEntitlement(product, sub);
  return getSubscription(institutionId, productId);
}

/** "Turn off": instant, with the reason recorded. */
export async function disableProduct(
  institutionId: string,
  productId: string,
  reason: string,
  actor: Actor,
): Promise<SubscriptionDto> {
  const { product, sub } = await loadPair(institutionId, productId);
  if (!sub || sub.status === 'not_contracted' || sub.status === 'ended') {
    throw notContracted(product.name);
  }
  if (sub.status === 'paused') return getSubscription(institutionId, productId);
  sub.status = 'paused';
  sub.changedBy = new Types.ObjectId(actor.id);
  sub.changedByName = actor.name;
  sub.changedAt = new Date();
  sub.lastReason = reason;
  await sub.save();
  await logAudit(actor, {
    institutionId,
    action: 'product_disable',
    target: { type: 'subscription', id: sub._id, label: product.name },
    before: { status: 'active' },
    after: { status: 'paused', reason },
  });
  await notifyAssignedAdmins(institutionId, {
    kind: 'product_disable',
    title: `${product.name} turned off`,
    body: `${actor.name} turned ${product.name} off: "${reason}"`,
    href: `/w/${institutionId}/products`,
  });
  await pushEntitlement(product, sub);
  return getSubscription(institutionId, productId);
}

/** Deployment mode, CRM name and sub-feature toggles (contracted sub-features only). */
export async function updateSubscription(
  institutionId: string,
  productId: string,
  input: UpdateSubscriptionInput,
  actor: Actor,
): Promise<SubscriptionDto> {
  const { product, sub: existing } = await loadPair(institutionId, productId);
  const contracts = await currentContracts(institutionId);
  const covering = coveringLine(contracts, product._id);
  const sub =
    existing ??
    new Subscription({
      institutionId: new Types.ObjectId(institutionId),
      productId: product._id,
      status: 'not_contracted',
    });

  if (input.deploymentMode !== undefined && input.deploymentMode !== null) {
    if (!product.deploymentModes.includes(input.deploymentMode)) {
      throw badRequest(`${product.name} is not offered in that deployment mode`);
    }
  }
  if (input.enabledSubFeatures !== undefined) {
    const contracted = new Set(covering?.line.subFeatures ?? []);
    const known = new Set(product.subFeatures.map((f) => f.key));
    for (const key of input.enabledSubFeatures) {
      if (!known.has(key)) throw badRequest(`${product.name} has no sub-feature "${key}"`);
      if (!contracted.has(key)) {
        const name = product.subFeatures.find((f) => f.key === key)?.name ?? key;
        throw notContracted(`${product.name}: ${name}`);
      }
    }
  }

  const before = {
    deploymentMode: sub.deploymentMode ?? null,
    crmName: sub.crmName ?? null,
    enabledSubFeatures: [...sub.enabledSubFeatures],
  };
  if (input.deploymentMode !== undefined) sub.deploymentMode = input.deploymentMode;
  if (input.crmName !== undefined) sub.crmName = input.crmName;
  if (sub.deploymentMode !== 'crm_embedded') sub.crmName = null;
  if (input.enabledSubFeatures !== undefined)
    sub.enabledSubFeatures = [...new Set(input.enabledSubFeatures)];
  const after = {
    deploymentMode: sub.deploymentMode ?? null,
    crmName: sub.crmName ?? null,
    enabledSubFeatures: [...sub.enabledSubFeatures],
  };
  const diff = diffFields(before, after);
  if (diff) {
    sub.changedBy = new Types.ObjectId(actor.id);
    sub.changedByName = actor.name;
    sub.changedAt = new Date();
    await sub.save();
    await logAudit(actor, {
      institutionId,
      action: 'subscription_update',
      target: { type: 'subscription', id: sub._id, label: product.name },
      before: diff.before,
      after: diff.after,
    });
    if (sub.status === 'active' || sub.status === 'paused') await pushEntitlement(product, sub);
  } else if (sub.isNew) {
    await sub.save();
  }
  return getSubscription(institutionId, productId);
}
