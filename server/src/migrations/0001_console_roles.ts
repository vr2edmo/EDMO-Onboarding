import { LEGACY_ROLE_MAP } from '@tce/shared';
import type { Migration } from './types.js';

/**
 * The catalog tool's two roles become the console's: `institution_admin` is now
 * `client_admin` (`super_admin` keeps its name). Users gain the console's fields with their
 * defaults, and audit entries written by the catalog tool gain a `target` so the console's
 * audit log can list them beside console actions.
 */
export const consoleRoles: Migration = {
  id: '0001_console_roles',
  description: 'Rename institution_admin to client_admin; add user and audit fields',
  async up({ db, dryRun, log }) {
    const users = db.collection('users');
    for (const [legacy, role] of Object.entries(LEGACY_ROLE_MAP)) {
      const n = await users.countDocuments({ role: legacy });
      log(`${n} user(s) with role ${legacy} → ${role}`);
      if (!dryRun && n > 0) await users.updateMany({ role: legacy }, { $set: { role } });
    }

    const defaults: Record<string, unknown> = {
      status: 'active',
      assignedInstitutionIds: [],
      grants: [],
      expiresAt: null,
      invitedBy: null,
      passwordUpdatedAt: null,
      lastLoginAt: null,
    };
    for (const [field, value] of Object.entries(defaults)) {
      const filter = { [field]: { $exists: false } };
      const n = await users.countDocuments(filter);
      if (n > 0) log(`${n} user(s) get ${field} = ${JSON.stringify(value)}`);
      if (!dryRun && n > 0) await users.updateMany(filter, { $set: { [field]: value } });
    }

    const audit = db.collection('auditLog');
    const missingTarget = { 'target.type': { $exists: false } };
    const n = await audit.countDocuments(missingTarget);
    log(`${n} audit entr${n === 1 ? 'y' : 'ies'} get a record target`);
    if (!dryRun && n > 0) {
      await audit.updateMany(missingTarget, [
        {
          $set: {
            target: { type: 'record', id: '$recordId', label: { $ifNull: ['$key', ''] } },
            userRole: { $ifNull: ['$userRole', null] },
          },
        },
      ]);
    }
  },
};
