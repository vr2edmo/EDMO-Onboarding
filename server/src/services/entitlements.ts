import { Types } from 'mongoose';
import type { Entitlement } from '@tce/shared';
import { Contract, toContractLineDto } from '../models/Contract.js';
import { Institution } from '../models/Institution.js';
import type { ProductDoc } from '../models/Product.js';
import { Subscription, type SubscriptionDoc } from '../models/Subscription.js';
import { WebhookDelivery } from '../models/WebhookDelivery.js';
import { postSignedWebhook } from './webhooks.js';

/** What a product may know about one institution's subscription. No contract rates here. */
export async function entitlementFor(
  product: ProductDoc,
  sub: SubscriptionDoc,
  institutionName?: string,
): Promise<Entitlement> {
  const name =
    institutionName ??
    (await Institution.findById(sub.institutionId, { name: 1 }))?.name ??
    'Unknown institution';
  let contractLine: Entitlement['contractLine'] = null;
  if (sub.contractId && sub.contractLineId) {
    const contract = await Contract.findById(sub.contractId);
    const line = contract?.lines.find((l) => l._id.equals(sub.contractLineId!));
    if (line) {
      const dto = toContractLineDto(line);
      contractLine = {
        billableUnit: dto.billableUnit,
        contractedVolume: dto.contractedVolume,
        startDate: dto.startDate,
        endDate: dto.endDate,
      };
    }
  }
  return {
    institutionId: sub.institutionId.toString(),
    institutionName: name,
    productKey: product.key,
    status: sub.status,
    active: sub.status === 'active',
    deploymentMode: sub.deploymentMode ?? null,
    crmName: sub.crmName ?? null,
    enabledSubFeatures: [...sub.enabledSubFeatures],
    contractLine,
    changedAt: sub.changedAt ? sub.changedAt.toISOString() : null,
  };
}

/** Every institution that has, or had, this product: active, paused and ended. */
export async function entitlementsFor(product: ProductDoc): Promise<Entitlement[]> {
  const subs = await Subscription.find({
    productId: product._id,
    status: { $in: ['active', 'paused', 'ended'] },
  }).sort({ institutionId: 1 });
  const institutions = await Institution.find(
    { _id: { $in: subs.map((s) => s.institutionId) } },
    { name: 1 },
  );
  const nameById = new Map(institutions.map((i) => [i._id.toString(), i.name]));
  const out: Entitlement[] = [];
  for (const sub of subs) {
    out.push(await entitlementFor(product, sub, nameById.get(sub.institutionId.toString())));
  }
  return out;
}

/**
 * Pushes the current entitlement to the product's webhook and records the attempt. Called
 * after every toggle and every contract change that touched the product.
 */
export async function pushEntitlement(product: ProductDoc, sub: SubscriptionDoc): Promise<void> {
  const entitlement = await entitlementFor(product, sub);
  const result = await postSignedWebhook(
    product.webhookUrl,
    product.webhookSecret,
    'entitlement.changed',
    entitlement,
  );
  await WebhookDelivery.create({
    productId: product._id,
    institutionId: new Types.ObjectId(sub.institutionId),
    event: 'entitlement.changed',
    url: product.webhookUrl ?? '',
    status: result.status,
    responseStatus: result.responseStatus,
    error: result.error,
    attemptedAt: new Date(),
  });
}
