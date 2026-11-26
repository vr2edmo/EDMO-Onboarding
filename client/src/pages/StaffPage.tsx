import { useState } from 'react';
import { Pencil, Plus, Users } from 'lucide-react';
import { ROLE_LABELS, type StaffUser } from '@tce/shared';
import { useStaff } from '../api/staff.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { AppShell } from '../components/layout/AppShell.tsx';
import { staffNav } from '../components/layout/staffNav.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Card } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Table, Td, Th, Tr } from '../components/ui/Table.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { StaffDialog } from '../components/staff/StaffDialog.tsx';
import { formatDate, formatRelativeTime } from '../lib/format.ts';

/** Super Admin: EDMO staff accounts and which institutions each Admin is assigned to. */
export function StaffPage() {
  const { user } = useAuth();
  const staff = useStaff();
  const [editing, setEditing] = useState<StaffUser | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <AppShell nav={staffNav(user)}>
      <PageHeader
        eyebrow="EDMO"
        title="EDMO staff"
        description="Super Admins see every institution. EDMO Admins see only the institutions assigned to them here."
        actions={
          <Button icon={<Plus />} onClick={() => setCreating(true)}>
            Add staff
          </Button>
        }
      />

      <Card>
        {staff.isPending ? (
          <div className="flex justify-center py-16">
            <Spinner label="Loading staff" />
          </div>
        ) : staff.isError ? (
          <ErrorState error={staff.error} onRetry={() => void staff.refetch()} />
        ) : staff.data.length === 0 ? (
          <EmptyState icon={<Users aria-hidden />} title="No staff accounts" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Role</Th>
                <Th>Assigned institutions</Th>
                <Th>Status</Th>
                <Th>Last sign-in</Th>
                <Th>Added</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {staff.data.map((s) => (
                <Tr key={s.id}>
                  <Td>
                    <p className="font-medium text-ink">
                      {s.name}
                      {s.id === user?.id ? (
                        <span className="ml-1.5 type-body-sm text-ink-tertiary">(you)</span>
                      ) : null}
                    </p>
                    <p className="type-body-sm text-ink-tertiary">{s.email}</p>
                  </Td>
                  <Td>
                    <Badge tone={s.role === 'super_admin' ? 'brand' : 'info'}>
                      {ROLE_LABELS[s.role]}
                    </Badge>
                  </Td>
                  <Td className="text-ink-secondary">
                    {s.role === 'super_admin' ? (
                      <span className="text-ink-tertiary">All institutions</span>
                    ) : s.assignedInstitutions.length === 0 ? (
                      <Badge tone="warning">None assigned</Badge>
                    ) : (
                      <span
                        className="line-clamp-2"
                        title={s.assignedInstitutions.map((i) => i.name).join(', ')}
                      >
                        {s.assignedInstitutions.map((i) => i.name).join(', ')}
                      </span>
                    )}
                  </Td>
                  <Td>
                    {s.status === 'active' ? (
                      <Badge tone="success" dot>
                        Active
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Disabled</Badge>
                    )}
                  </Td>
                  <Td className="text-ink-tertiary">
                    {s.lastLoginAt ? formatRelativeTime(s.lastLoginAt) : 'Never'}
                  </Td>
                  <Td className="text-ink-tertiary">{formatDate(s.createdAt)}</Td>
                  <Td className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Pencil />}
                      onClick={() => setEditing(s)}
                    >
                      Edit
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <StaffDialog user={null} open={creating} onClose={() => setCreating(false)} />
      <StaffDialog user={editing} open={editing !== null} onClose={() => setEditing(null)} />
    </AppShell>
  );
}
