import { useState } from 'react';
import { MailPlus, Pencil, RotateCw, UserPlus, Users } from 'lucide-react';
import { DEPLOYMENT_MODE_LABELS, PERMISSION_LABELS, ROLE_LABELS, type Delegate } from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { useInstitutionUsers } from '../api/institutions.ts';
import { useSubscriptions } from '../api/products.ts';
import { useDelegateAction, useDelegates } from '../api/team.ts';
import { errorMessage } from '../api/client.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { Table, Td, Th, Tr } from '../components/ui/Table.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { DelegateDialog } from '../components/team/DelegateDialog.tsx';
import { ProductUsersCard } from '../components/team/ProductUsersCard.tsx';
import { CreateAdminDialog } from '../components/workspaces/CreateAdminDialog.tsx';
import { formatDate, formatRelativeTime } from '../lib/format.ts';
import { useNow } from '../lib/useNow.ts';

/** Client Admins, delegates, and the users of standalone products. */
export function TeamPage() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const canManage = can('team.manage');
  const now = useNow(60_000, true);
  const delegates = useDelegates(ws.id);
  const users = useInstitutionUsers(ws.id);
  const subscriptions = useSubscriptions(ws.id);
  const [dialog, setDialog] = useState<{ delegate: Delegate | null } | null>(null);
  const [addingAdmin, setAddingAdmin] = useState(false);
  const revoke = useDelegateAction(ws.id, 'revoke');
  const reinstate = useDelegateAction(ws.id, 'reinstate');
  const resend = useDelegateAction(ws.id, 'resend');
  const [error, setError] = useState<string | null>(null);
  const [invited, setInvited] = useState<{ email: string; link: string | undefined } | null>(null);
  const run = (p: Promise<unknown>) => {
    setError(null);
    p.catch((err) => setError(errorMessage(err)));
  };
  const clientAdmins = (users.data ?? []).filter((u) => u.role === 'client_admin');
  const contracted = (subscriptions.data ?? []).filter(
    (s) => s.status === 'active' || s.status === 'paused',
  );

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Team"
        description="Client Admins run the account. Delegates are invited for specific tasks with only the permissions they need. Standalone products have their own users, managed here."
        actions={
          canManage ? (
            <Button icon={<UserPlus />} onClick={() => setDialog({ delegate: null })}>
              Invite delegate
            </Button>
          ) : null
        }
      />
      {error ? (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      ) : null}
      {invited ? (
        <Alert tone="success" title={`Invitation sent to ${invited.email}`} className="mb-4">
          {invited.link ? (
            <span className="block">
              If the email does not arrive, hand over this link; it works for a limited time:{' '}
              <code className="break-all font-mono type-body-sm">{invited.link}</code>
            </span>
          ) : null}
        </Alert>
      ) : null}
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader
            title="Client Admins"
            description="Business stakeholders with full access to this account. Provisioned by EDMO."
            actions={
              can('clientAdmins.manage') ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<UserPlus />}
                  onClick={() => setAddingAdmin(true)}
                >
                  Add Client Admin
                </Button>
              ) : null
            }
          />
          <CardBody className="pt-3">
            {users.isPending ? (
              <Spinner label="Loading" />
            ) : users.isError ? (
              <Alert tone="error">{errorMessage(users.error)}</Alert>
            ) : clientAdmins.length === 0 ? (
              <p className="type-body-md text-ink-tertiary">No Client Admin yet.</p>
            ) : (
              <ul className="divide-y divide-line-subtle">
                {clientAdmins.map((u) => (
                  <li
                    key={u.id}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate type-body-md font-medium text-ink">{u.name}</p>
                      <p className="truncate type-body-sm text-ink-tertiary">{u.email}</p>
                    </div>
                    <span className="flex items-center gap-2 type-body-sm text-ink-tertiary">
                      {u.status === 'disabled' ? <Badge tone="warning">Disabled</Badge> : null}
                      {u.lastLoginAt
                        ? `Signed in ${formatRelativeTime(u.lastLoginAt)}`
                        : 'Never signed in'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Delegates"
            description="Invited for specific tasks. Revoking takes effect on their next request."
          />
          <CardBody className="pt-3">
            {delegates.isPending ? (
              <Spinner label="Loading delegates" />
            ) : delegates.isError ? (
              <ErrorState error={delegates.error} onRetry={() => void delegates.refetch()} />
            ) : delegates.data.length === 0 ? (
              <EmptyState
                icon={<Users aria-hidden />}
                title="No delegates yet"
                description="Invite IT staff to set up a connector, or a registrar to verify catalog data."
                className="py-8"
                action={
                  canManage ? (
                    <Button icon={<UserPlus />} onClick={() => setDialog({ delegate: null })}>
                      Invite delegate
                    </Button>
                  ) : null
                }
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Name</Th>
                    <Th>Permissions</Th>
                    <Th>Status</Th>
                    <Th>Access ends</Th>
                    {canManage ? <Th className="text-right">Actions</Th> : null}
                  </tr>
                </thead>
                <tbody>
                  {delegates.data.map((d) => (
                    <Tr key={d.id}>
                      <Td>
                        <p className="font-medium text-ink">{d.name}</p>
                        <p className="type-body-sm text-ink-tertiary">
                          {d.email} · {ROLE_LABELS[d.role]}
                        </p>
                      </Td>
                      <Td>
                        <span className="flex flex-wrap gap-1">
                          {d.grants.map((g) => (
                            <Badge
                              key={`${g.permission}-${g.resourceId ?? ''}`}
                              tone="neutral"
                              title={PERMISSION_LABELS[g.permission]}
                            >
                              {g.permission}
                              {g.resourceId ? ` · ${g.resourceId}` : ''}
                            </Badge>
                          ))}
                        </span>
                      </Td>
                      <Td>
                        <DelegateStatus delegate={d} now={now} />
                      </Td>
                      <Td className="text-ink-secondary">
                        {d.expiresAt ? formatDate(d.expiresAt) : 'No expiry'}
                      </Td>
                      {canManage ? (
                        <Td className="text-right">
                          <div className="flex justify-end gap-1">
                            {d.passwordPending && d.status === 'active' ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={<MailPlus />}
                                loading={resend.isPending}
                                onClick={() =>
                                  run(
                                    resend
                                      .mutateAsync(d.id)
                                      .then((r) =>
                                        setInvited({ email: r.delegate.email, link: r.link }),
                                      ),
                                  )
                                }
                              >
                                Re-send
                              </Button>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Pencil />}
                              onClick={() => setDialog({ delegate: d })}
                            >
                              Edit
                            </Button>
                            {d.status === 'active' ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={revoke.isPending}
                                onClick={() => run(revoke.mutateAsync(d.id))}
                              >
                                Revoke
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={<RotateCw />}
                                loading={reinstate.isPending}
                                onClick={() => run(reinstate.mutateAsync(d.id))}
                              >
                                Reinstate
                              </Button>
                            )}
                          </div>
                        </Td>
                      ) : null}
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>

        {contracted.map((s) =>
          s.deploymentMode === 'standalone' ? (
            <ProductUsersCard
              key={s.product.id}
              subscription={s}
              canManage={can('productUsers.manage')}
            />
          ) : (
            <Card key={s.product.id}>
              <CardHeader
                title={`${s.product.name} users`}
                description={
                  s.deploymentMode === 'crm_embedded'
                    ? `${s.product.name} runs inside ${s.crmName ?? 'your CRM'} (${DEPLOYMENT_MODE_LABELS.crm_embedded}): its users are managed in the CRM.`
                    : 'Set the deployment mode on the Products screen to manage this product’s users.'
                }
              />
            </Card>
          ),
        )}
      </div>
      <DelegateDialog
        institutionId={ws.id}
        delegate={dialog?.delegate ?? null}
        open={dialog !== null}
        onClose={() => setDialog(null)}
        onInvited={(link, email) => setInvited({ link, email })}
      />
      <CreateAdminDialog
        institution={ws}
        open={addingAdmin}
        onClose={() => setAddingAdmin(false)}
      />
    </>
  );
}

function DelegateStatus({ delegate: d, now }: { delegate: Delegate; now: number }) {
  if (d.status === 'disabled') return <Badge tone="warning">Revoked</Badge>;
  if (d.expiresAt && Date.parse(d.expiresAt) < now) return <Badge tone="neutral">Expired</Badge>;
  if (d.passwordPending) {
    const s = d.invite?.status;
    if (s === 'expired') return <Badge tone="warning">Link expired</Badge>;
    if (s === 'revoked') return <Badge tone="neutral">Invite revoked</Badge>;
    return <Badge tone="info">Invited</Badge>;
  }
  return (
    <Badge tone="success" dot>
      Active
    </Badge>
  );
}
