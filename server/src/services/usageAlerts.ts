import { Types } from 'mongoose';
import { USAGE_ALERT_THRESHOLDS } from '@tce/shared';
import { env } from '../config/env.js';
import { Institution } from '../models/Institution.js';
import type { ProductDoc } from '../models/Product.js';
import { UsageAlert } from '../models/UsageAlert.js';
import { User } from '../models/User.js';
import { logAudit, SYSTEM_ACTOR } from './audit.js';
import { coveringLine, currentContracts } from './contracts.js';
import { sendMail } from './mailer.js';
import { assignedAdminIds, notifyUsers } from './notifications.js';

/**
 * Fires the 80% and 100% alerts for one institution and product when usage in the current
 * term crosses them. Each fires once per contract line (the unique index enforces it, so two
 * concurrent batches cannot double-fire), in-app to the Client Admins and the assigned EDMO
 * Admins, and by email to the same people.
 */
export async function checkUsageAlerts(
  institutionId: string,
  product: ProductDoc,
  today = new Date(),
): Promise<void> {
  const contracts = await currentContracts(institutionId);
  const covering = coveringLine(contracts, product._id, today);
  if (!covering || covering.line.contractedVolume <= 0) return;
  const { line } = covering;
  // Imported lazily to avoid a circular import at module load.
  const { dailyUsage, lineWindow, sumUsage } = await import('./usage.js');
  const window = lineWindow(line, today);
  const used = sumUsage(await dailyUsage(institutionId, product._id, window.from, window.to));
  const percent = (used / line.contractedVolume) * 100;

  for (const threshold of USAGE_ALERT_THRESHOLDS) {
    if (percent < threshold) continue;
    const exists = await UsageAlert.exists({
      institutionId: new Types.ObjectId(institutionId),
      productId: product._id,
      contractLineId: line._id,
      threshold,
    });
    if (exists) continue;
    const institution = await Institution.findById(institutionId);
    const clientAdmins = await User.find({
      role: 'client_admin',
      status: 'active',
      institutionId,
    }).select('_id email');
    const adminIds = await assignedAdminIds(institutionId);
    const admins = await User.find({ _id: { $in: adminIds } }).select('_id email');
    const recipients = [...clientAdmins, ...admins];
    const emails = [...new Set(recipients.map((u) => u.email))];
    try {
      await UsageAlert.create({
        institutionId: new Types.ObjectId(institutionId),
        productId: product._id,
        contractLineId: line._id,
        threshold,
        used,
        contractedVolume: line.contractedVolume,
        firedAt: new Date(),
        emailedTo: emails,
      });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) continue; // another batch fired it first
      throw err;
    }
    const name = institution?.name ?? 'Institution';
    const title =
      threshold >= 100
        ? `${product.name}: contracted volume used up`
        : `${product.name}: ${threshold}% of contracted volume used`;
    const body = `${used.toLocaleString('en-US')} of ${line.contractedVolume.toLocaleString('en-US')} ${line.billableUnit}s used this term${
      threshold >= 100 ? `. Further usage is billed at the overage rate.` : '.'
    }`;
    const href = `/w/${institutionId}/usage`;
    await notifyUsers(
      recipients.map((u) => u._id),
      { institutionId, kind: 'usage_alert', title, body, href },
    );
    await sendMail({
      to: emails,
      subject: `${name}: ${title}`,
      text: `${body}\n\nSee usage: ${env.CONSOLE_URL}${href}\n\nThis alert fires once per threshold per contract term.`,
    });
    await logAudit(SYSTEM_ACTOR, {
      institutionId,
      action: 'usage_alert',
      target: { type: 'usage', id: line._id, label: `${product.name} ${threshold}%` },
      after: { threshold, used, contractedVolume: line.contractedVolume, emailedTo: emails },
    });
  }
}
