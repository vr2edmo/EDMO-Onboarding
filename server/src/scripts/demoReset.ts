/**
 * `npm run demo:reset [-- --name "Northgate University"]`: removes the institution(s) the
 * scripted demo creates by hand (docs/DEMO_RUNBOOK.md), with everything they own, so the
 * demo can be run again from "New institution". Defaults to "Northgate University". The
 * seeded accounts and the `seed:demo` institutions are left alone (`npm run seed:demo`
 * recreates those).
 */
import { connectDb, disconnectDb } from '../config/db.js';
import { Institution } from '../models/Institution.js';
import { removeInstitutions } from '../services/demoData.js';

function namesFromArgs(argv: string[]): string[] {
  const names: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--name' && argv[i + 1]) {
      names.push(argv[i + 1]!);
      i += 1;
    }
  }
  return names.length ? names : ['Northgate University'];
}

async function main(): Promise<void> {
  const names = namesFromArgs(process.argv.slice(2));
  await connectDb();
  const docs = await Institution.find({ name: { $in: names }, demo: false });
  if (docs.length === 0) {
    console.log(
      `Nothing to remove: no institution named ${names.map((n) => `"${n}"`).join(', ')}.`,
    );
  } else {
    const removed = await removeInstitutions(docs.map((d) => d._id));
    for (const d of docs) console.log(`  Removed ${d.name} and everything it owned`);
    console.log(
      `Demo reset: ${removed} institution(s) removed. Run the demo again from "New institution".`,
    );
  }
  await disconnectDb();
}

main().catch((err: unknown) => {
  console.error('Demo reset failed:', err);
  process.exit(1);
});
