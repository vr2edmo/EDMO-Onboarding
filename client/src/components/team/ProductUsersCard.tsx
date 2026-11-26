import { useState, type FormEvent } from 'react';
import { Plus, RefreshCw, UserCog } from 'lucide-react';
import {
  PRODUCT_USER_ROLES,
  PRODUCT_USER_ROLE_LABELS,
  createProductUserSchema,
  updateProductUserSchema,
  type ProductUser,
  type ProductUserRole,
  type Subscription,
} from '@tce/shared';
import {
  useCreateProductUser,
  useProductUserAction,
  useProductUsers,
  useUpdateProductUser,
} from '../../api/team.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Card, CardBody, CardHeader } from '../ui/Card.tsx';
import { Button } from '../ui/Button.tsx';
import { Badge } from '../ui/Badge.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input } from '../ui/Input.tsx';
import { Alert } from '../ui/Alert.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { Table, Td, Th, Tr } from '../ui/Table.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';
import { formatRelativeTime } from '../../lib/format.ts';

/** The users of one standalone product: registrars and processors, pushed to the product. */
export function ProductUsersCard({
  subscription: s,
  canManage,
}: {
  subscription: Subscription;
  canManage: boolean;
}) {
  const users = useProductUsers(s.institutionId, s.product.id);
  const [dialog, setDialog] = useState<{ user: ProductUser | null } | null>(null);
  const deactivate = useProductUserAction(s.institutionId, s.product.id, 'deactivate');
  const reactivate = useProductUserAction(s.institutionId, s.product.id, 'reactivate');
  const sync = useProductUserAction(s.institutionId, s.product.id, 'sync');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => {
    setError(null);
    p.catch((err) => setError(errorMessage(err)));
  };

  return (
    <Card>
      <CardHeader
        title={`${s.product.name} users`}
        description="Accounts inside the product, not console accounts. Changes are pushed to the product."
        actions={
          canManage ? (
            <Button size="sm" icon={<Plus />} onClick={() => setDialog({ user: null })}>
              Add user
            </Button>
          ) : null
        }
      />
      <CardBody className="pt-3">
        {error ? (
          <Alert tone="error" className="mb-3">
            {error}
          </Alert>
        ) : null}
        {users.isPending ? (
          <Spinner label="Loading users" />
        ) : users.isError ? (
          <Alert tone="error">{errorMessage(users.error)}</Alert>
        ) : users.data.length === 0 ? (
          <p className="type-body-md text-ink-tertiary">
            No users yet.
            {canManage ? ' Add the registrars and processors who work in the product.' : ''}
          </p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Roles</Th>
                <Th>Status</Th>
                <Th>Product sync</Th>
                {canManage ? <Th className="text-right">Actions</Th> : null}
              </tr>
            </thead>
            <tbody>
              {users.data.map((u) => (
                <Tr key={u.id}>
                  <Td>
                    <p className="font-medium text-ink">{u.name}</p>
                    <p className="type-body-sm text-ink-tertiary">{u.email}</p>
                  </Td>
                  <Td className="text-ink-secondary">
                    {u.roles.map((r) => PRODUCT_USER_ROLE_LABELS[r]).join(', ')}
                  </Td>
                  <Td>
                    {u.status === 'active' ? (
                      <Badge tone="success" dot>
                        Active
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Deactivated</Badge>
                    )}
                  </Td>
                  <Td>
                    <span className="flex items-center gap-2">
                      <Badge
                        tone={
                          u.sync.status === 'synced'
                            ? 'success'
                            : u.sync.status === 'failed'
                              ? 'error'
                              : 'warning'
                        }
                      >
                        {u.sync.status === 'synced'
                          ? 'Synced'
                          : u.sync.status === 'failed'
                            ? 'Failed'
                            : 'Pending'}
                      </Badge>
                      <span
                        className="type-body-sm text-ink-tertiary"
                        title={u.sync.error ?? undefined}
                      >
                        {u.sync.at ? formatRelativeTime(u.sync.at) : ''}
                        {u.sync.error ? ` · ${u.sync.error}` : ''}
                      </span>
                      {canManage && u.sync.status !== 'synced' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<RefreshCw />}
                          loading={sync.isPending}
                          onClick={() => run(sync.mutateAsync(u.id))}
                        >
                          Retry
                        </Button>
                      ) : null}
                    </span>
                  </Td>
                  {canManage ? (
                    <Td className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<UserCog />}
                          onClick={() => setDialog({ user: u })}
                        >
                          Edit
                        </Button>
                        {u.status === 'active' ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={deactivate.isPending}
                            onClick={() => run(deactivate.mutateAsync(u.id))}
                          >
                            Deactivate
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={reactivate.isPending}
                            onClick={() => run(reactivate.mutateAsync(u.id))}
                          >
                            Reactivate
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
      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog?.user ? `Edit ${dialog.user.name}` : `Add a ${s.product.name} user`}
        description="Registrars manage the product's rules; processors do the day-to-day work."
      >
        {dialog ? (
          <ProductUserForm
            key={dialog.user?.id ?? 'new'}
            subscription={s}
            user={dialog.user}
            onClose={() => setDialog(null)}
          />
        ) : null}
      </Dialog>
    </Card>
  );
}

function ProductUserForm({
  subscription: s,
  user,
  onClose,
}: {
  subscription: Subscription;
  user: ProductUser | null;
  onClose: () => void;
}) {
  const create = useCreateProductUser(s.institutionId, s.product.id);
  const update = useUpdateProductUser(s.institutionId, s.product.id);
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [roles, setRoles] = useState<ProductUserRole[]>(user?.roles ?? ['processor']);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    try {
      if (user) {
        const parsed = updateProductUserSchema.safeParse({ name, roles });
        if (!parsed.success) {
          setErrors(zodFieldErrors(parsed.error));
          return;
        }
        await update.mutateAsync({ id: user.id, ...parsed.data });
      } else {
        const parsed = createProductUserSchema.safeParse({ name, email, roles });
        if (!parsed.success) {
          setErrors(zodFieldErrors(parsed.error));
          return;
        }
        await create.mutateAsync(parsed.data);
      }
      setErrors({});
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <Field label="Full name" htmlFor="pu-name" error={errors.name} required>
        <Input
          id="pu-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          invalid={Boolean(errors.name)}
          autoComplete="off"
        />
      </Field>
      <Field label="Email" htmlFor="pu-email" error={errors.email} required>
        <Input
          id="pu-email"
          type="email"
          value={email}
          disabled={Boolean(user)}
          onChange={(e) => setEmail(e.target.value)}
          invalid={Boolean(errors.email)}
          autoComplete="off"
        />
      </Field>
      <Field label="Roles" htmlFor="pu-roles" error={errors.roles} required>
        <div className="flex gap-4">
          {PRODUCT_USER_ROLES.map((r) => (
            <label key={r} className="flex items-center gap-2 type-body-md text-ink">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-brand)]"
                checked={roles.includes(r)}
                onChange={(e) =>
                  setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))
                }
              />
              {PRODUCT_USER_ROLE_LABELS[r]}
            </label>
          ))}
        </div>
      </Field>
      <div className="-mx-6 -mb-5 flex items-center justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending || update.isPending}>
          {user ? 'Save changes' : 'Add user'}
        </Button>
      </div>
    </form>
  );
}
