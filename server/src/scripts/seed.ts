/**
 * Seeds one Super Admin, one EDMO Admin and one demo institution with a Client Admin, from
 * SEED_* values in .env. Safe to re-run: existing accounts are updated in place (including
 * the password, so the demo password in .env is always the one that works).
 */
import { env } from '../config/env.js';
import { connectDb, disconnectDb } from '../config/db.js';
import { hashPassword } from '../auth/password.js';
import { Institution } from '../models/Institution.js';
import { User } from '../models/User.js';
import { toPublicUser } from '../models/User.js';
import { Contract } from '../models/Contract.js';
import { ensureDefaultProducts } from '../services/productCatalog.js';
import { ensureStubProductKeys } from '../services/stubKeys.js';
import { createContract } from '../services/contracts.js';
import { STUB_KEYS_FILE } from '../stub-product/index.js';

function requireValue(name: string, value: string): string {
  if (!value) {
    console.error(`Seed aborted: ${name} is empty in .env`);
    process.exit(1);
  }
  return value;
}

async function main(): Promise<void> {
  const superAdminPassword = requireValue(
    'SEED_SUPER_ADMIN_PASSWORD',
    env.SEED_SUPER_ADMIN_PASSWORD,
  );
  const adminPassword = requireValue('SEED_ADMIN_PASSWORD', env.SEED_ADMIN_PASSWORD);
  // The EDMO Admin falls back to the Super Admin's password so an older .env still seeds.
  const staffPassword = env.SEED_STAFF_PASSWORD || superAdminPassword;

  await connectDb();

  const superAdmin = await User.findOneAndUpdate(
    { email: env.SEED_SUPER_ADMIN_EMAIL.toLowerCase() },
    {
      $set: {
        name: env.SEED_SUPER_ADMIN_NAME,
        role: 'super_admin',
        status: 'active',
        institutionId: null,
        assignedInstitutionIds: [],
        passwordHash: await hashPassword(superAdminPassword),
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );

  const institution = await Institution.findOneAndUpdate(
    { name: env.SEED_INSTITUTION_NAME },
    {
      $set: {
        catalogYear: env.SEED_INSTITUTION_CATALOG_YEAR,
        termSystem: env.SEED_INSTITUTION_TERM_SYSTEM,
        state: env.SEED_INSTITUTION_STATE || null,
      },
      $setOnInsert: { createdBy: superAdmin._id },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );

  await User.findOneAndUpdate(
    { email: env.SEED_STAFF_EMAIL.toLowerCase() },
    {
      $set: {
        name: env.SEED_STAFF_NAME,
        role: 'admin',
        status: 'active',
        institutionId: null,
        passwordHash: await hashPassword(staffPassword),
      },
      $addToSet: { assignedInstitutionIds: institution._id },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );

  await User.findOneAndUpdate(
    { email: env.SEED_ADMIN_EMAIL.toLowerCase() },
    {
      $set: {
        name: env.SEED_ADMIN_NAME,
        role: 'client_admin',
        status: 'active',
        institutionId: institution._id,
        passwordHash: await hashPassword(adminPassword),
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );

  // The product catalog, the stub product's keys, and a demo contract for the demo institution.
  const products = await ensureDefaultProducts();
  const stubKeys = await ensureStubProductKeys();
  if (!(await Contract.exists({ institutionId: institution._id }))) {
    const year = new Date().getUTCFullYear();
    const line = (key: string, volume: number, rate: number, subFeatures: string[] = []) => {
      const product = products.find((p) => p.key === key);
      if (!product) throw new Error(`Seed: product ${key} missing`);
      return {
        productId: product._id.toString(),
        contractedVolume: volume,
        ratePerUnit: rate,
        overageRate: null,
        startDate: null,
        endDate: null,
        subFeatures,
        notes: null,
      };
    };
    await createContract(
      institution._id.toString(),
      {
        sowReference: 'SOW-DEMO-001',
        startDate: `${year}-07-01`,
        endDate: `${year + 1}-06-30`,
        notes: 'Demo contract created by npm run seed.',
        amendmentNote: null,
        lines: [line('tce', 5000, 4.5, ['program_recommendations']), line('gpa', 5000, 1.25)],
      },
      toPublicUser(superAdmin),
    );
  }

  console.log('Seed complete.');
  console.log(`  Super Admin:   ${env.SEED_SUPER_ADMIN_EMAIL}`);
  console.log(`  EDMO Admin:    ${env.SEED_STAFF_EMAIL} (assigned to ${institution.name})`);
  console.log(`  Institution:   ${institution.name} (${institution._id.toString()})`);
  console.log(`  Client Admin:  ${env.SEED_ADMIN_EMAIL}`);
  console.log('  Passwords are the SEED_* values in .env.');
  console.log(`  Products:      ${products.map((p) => p.key).join(', ')}`);
  console.log(`  Stub keys:     ${STUB_KEYS_FILE} (${stubKeys.products.length} products)`);

  await disconnectDb();
}

main().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
