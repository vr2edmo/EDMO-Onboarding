/**
 * `npm run demo:usage -- --institution "Northgate University" --product tce --percent 85`:
 * pushes usage for one product of one institution up to a share of its contracted volume,
 * the way the product would through the usage API, so the demo can show "usage near its
 * limit" (and the 80% alert) on an institution created minutes ago. Events are spread over
 * the contract term so far. Re-running adds the difference, never duplicates.
 */
import type { UsageEventInput } from '@tce/shared';
import { connectDb, disconnectDb } from '../config/db.js';
import { Institution } from '../models/Institution.js';
import { Product } from '../models/Product.js';
import { coveringLine, currentContracts } from '../services/contracts.js';
import { shapeUsage } from '../services/demoData.js';
import { dailyUsage, ingestUsage, lineWindow, sumUsage } from '../services/usage.js';

function arg(argv: string[], name: string, fallback: string): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const institutionName = arg(argv, 'institution', 'Northgate University');
  const productKey = arg(argv, 'product', 'tce');
  const percent = Number(arg(argv, 'percent', '85'));
  if (!Number.isFinite(percent) || percent <= 0)
    throw new Error('--percent must be a number above 0');

  await connectDb();
  const institution = await Institution.findOne({ name: institutionName });
  if (!institution) throw new Error(`No institution named "${institutionName}"`);
  const product = await Product.findOne({ key: productKey });
  if (!product) throw new Error(`No product with key "${productKey}"`);
  const covering = coveringLine(await currentContracts(institution._id), product._id);
  if (!covering)
    throw new Error(`${institution.name} has no current contract line for ${product.name}`);
  const line = covering.line;
  const today = new Date();
  const window = lineWindow(line, today);
  const used = sumUsage(
    await dailyUsage(institution._id.toString(), product._id, window.from, window.to),
  );
  const target = Math.round((line.contractedVolume * percent) / 100);
  const toAdd = target - used;
  if (toAdd <= 0) {
    console.log(
      `${institution.name} already has ${used} ${product.billableUnit}s of ${line.contractedVolume} (${Math.round((used / line.contractedVolume) * 100)}%); nothing added.`,
    );
    await disconnectDb();
    return;
  }
  const startDate = line.startDate.toISOString().slice(0, 10);
  const stamp = Date.now().toString(36);
  const events: UsageEventInput[] = shapeUsage(toAdd, startDate, today, toAdd + percent).map(
    (p) => ({
      idempotencyKey: `demo-usage:${institution._id.toString()}:${productKey}:${p.day}:${stamp}`,
      institutionId: institution._id.toString(),
      quantity: p.quantity,
      occurredAt: `${p.day}T15:00:00.000Z`,
      reference: `demo-${p.day}`,
    }),
  );
  let accepted = 0;
  for (let i = 0; i < events.length; i += 500) {
    accepted += (await ingestUsage(product, events.slice(i, i + 500))).accepted;
  }
  console.log(
    `${institution.name}: added ${toAdd.toLocaleString('en-US')} ${product.billableUnit}s of ${product.name} over ${accepted} days → ${target.toLocaleString('en-US')} of ${line.contractedVolume.toLocaleString('en-US')} (${percent}%).`,
  );
  if (percent >= 80)
    console.log('  The usage alert fired (bell, and email to the mail catcher if one is running).');
  await disconnectDb();
}

main().catch((err: unknown) => {
  console.error('Demo usage failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
