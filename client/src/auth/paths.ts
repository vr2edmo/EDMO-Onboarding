import { isEdmoStaff, type Role } from '@tce/shared';

/** Where a signed-in user lands: EDMO staff at the institutions list, clients in their own. */
export function homePathFor(user: { role: Role; institutionId: string | null }): string {
  return isEdmoStaff(user.role) ? '/institutions' : `/w/${user.institutionId}`;
}
