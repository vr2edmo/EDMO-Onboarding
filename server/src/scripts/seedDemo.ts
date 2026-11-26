/**
 * `npm run seed:demo`: three demo institutions with twelve months of usage, contracts and
 * invoices, one near its 80% alert and one in overage. Re-runnable: previous demo data is
 * removed first. Needs `npm run seed` to have run (the Super Admin enters the contracts).
 */
import { env } from '../config/env.js';
import { connectDb, disconnectDb } from '../config/db.js';
import { User } from '../models/User.js';
import { generateDemoData } from '../services/demoData.js';

async function main(): Promise<void> {
  await connectDb();
  const superAdmin = await User.findOne({
    email: env.SEED_SUPER_ADMIN_EMAIL.toLowerCase(),
    role: 'super_admin',
  });
  if (!superAdmin) {
    console.error('Run `npm run seed` first: the seeded Super Admin enters the demo contracts.');
    process.exit(1);
  }
  const staff = await User.findOne({ email: env.SEED_STAFF_EMAIL.toLowerCase(), role: 'admin' });
  const password = env.SEED_ADMIN_PASSWORD || env.SEED_SUPER_ADMIN_PASSWORD;
  if (!password) {
    console.error('Set SEED_ADMIN_PASSWORD in .env: the demo Client Admins use it.');
    process.exit(1);
  }
  const result = await generateDemoData({
    actor: superAdmin,
    assignTo: staff,
    clientAdminPassword: password,
    log: (m) => console.log(`  ${m}`),
  });
  console.log('Demo data ready.');
  for (const i of result.institutions) {
    console.log(`  ${i.name}: sign in as ${i.clientAdminEmail} (password: SEED_ADMIN_PASSWORD)`);
  }
  if (staff) console.log(`  All three are assigned to ${staff.email}.`);
  console.log(
    '  Usage alerts were emailed to the mail catcher (http://localhost:8025 with docker compose).',
  );
  await disconnectDb();
}

main().catch((err: unknown) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
