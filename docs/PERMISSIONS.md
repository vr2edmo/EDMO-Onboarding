# Roles and permissions

The console has four roles. A role is a bundle of permissions; every API route checks a
permission and the institution, never a role name (the only exceptions are the two client
route guards that pick which home screen to show). The one definition of both lives in
[`shared/src/permissions.ts`](../shared/src/permissions.ts); the client runs the same
`hasPermission` the server does, so navigation and buttons follow the server's rules.

## Roles

| Role         | Slug           | Who                                | Scope                                                         |
| ------------ | -------------- | ---------------------------------- | ------------------------------------------------------------- |
| Super Admin  | `super_admin`  | EDMO leadership and ops            | Every institution, plus staff accounts and global settings    |
| EDMO Admin   | `admin`        | EDMO staff (CSM, implementation)   | The institutions in their `assignedInstitutionIds`            |
| Client Admin | `client_admin` | The institution's business contact | Their own `institutionId`                                     |
| Delegate     | `delegate`     | Anyone a Client Admin invites      | Their own institution, limited to the permissions in `grants` |

The catalog tool's `institution_admin` became `client_admin`; `npm run migrate` converts
existing accounts (see "Migration" below).

A user also has a `status` (`active` or `disabled`) and, for a delegate, an optional
`expiresAt`. A disabled or expired account holds no permissions and its session ends on the
next request; signing in says why.

## Permissions

Institution-scoped unless marked global. "Implies" lists the permissions a holder also gets.

| Permission              | What it allows                                      | Implies                      | Used from |
| ----------------------- | --------------------------------------------------- | ---------------------------- | --------- |
| `institution.view`      | The overview screen                                 |                              | Phase 0   |
| `institution.manage`    | Edit the institution profile                        | `institution.view`           | Phase 0   |
| `institution.viewAs`    | View the console as the client (read-only)          | `institution.view`           | Phase 6   |
| `institution.goLive`    | Run the go-live check and mark the institution live | `institution.view`           | Phase 6   |
| `institutions.create`   | Create institutions (global)                        |                              | Phase 0   |
| `portfolio.view`        | The EDMO portfolio of institutions (global)         |                              | Phase 6   |
| `catalog.view`          | See sources, pages, extracted records and jobs      |                              | Phase 0   |
| `catalog.manage`        | Add sources, run and cancel extraction, export      | `catalog.view`               | Phase 0   |
| `catalog.verify`        | Edit, verify, resolve, add and delete records       | `catalog.view`               | Phase 0   |
| `team.view`             | See the institution's Client Admins and delegates   |                              | Phase 0   |
| `team.manage`           | Invite, edit and revoke delegates                   | `team.view`                  | Phase 3   |
| `clientAdmins.manage`   | Provision Client Admins (EDMO staff)                | `team.view`                  | Phase 0   |
| `audit.view`            | The institution's audit log                         |                              | Phase 0   |
| `products.view`         | See products and subscriptions                      |                              | Phase 1   |
| `products.manage`       | Turn contracted products on or off                  | `products.view`              | Phase 1   |
| `requests.view`         | See the institution's requests                      |                              | Phase 1   |
| `requests.create`       | Create requests to EDMO                             | `requests.view`              | Phase 1   |
| `requests.manage`       | Work the requests inbox (EDMO staff)                | `requests.view`              | Phase 1   |
| `contracts.manage`      | Enter contracts, lines and rate cards (EDMO staff)  | `billing.view`, `usage.view` | Phase 1   |
| `invoices.manage`       | Upload invoices (EDMO staff)                        | `billing.view`               | Phase 2   |
| `usage.view`            | Usage against contracted volumes                    |                              | Phase 2   |
| `billing.view`          | Contract terms, rates, invoices, estimate           |                              | Phase 2   |
| `productUsers.manage`   | Standalone product users                            |                              | Phase 3   |
| `connectors.view`       | Connector list, health and runs                     |                              | Phase 4   |
| `connectors.manage`     | Set up, test and run connectors                     | `connectors.view`            | Phase 4   |
| `connectors.approve`    | Approve a write connector's go-live                 | `connectors.view`            | Phase 5   |
| `staff.manage`          | EDMO staff accounts and assignments (global)        |                              | Phase 0   |
| `productCatalog.manage` | The product catalog (global)                        |                              | Phase 1   |
| `apiKeys.manage`        | Product API keys (global)                           |                              | Phase 1   |
| `settings.manage`       | Global settings (global)                            |                              | later     |

### Bundles

- **Client Admin:** `institution.manage`, `catalog.manage`, `catalog.verify`, `team.manage`,
  `audit.view`, `products.manage`, `requests.create`, `usage.view`, `billing.view`,
  `productUsers.manage`, `connectors.manage`, `connectors.approve` (plus what they imply).
- **EDMO Admin:** everything a Client Admin has, in assigned institutions, plus
  `institution.viewAs`, `institution.goLive`, `institutions.create`, `portfolio.view`,
  `clientAdmins.manage`, `requests.manage`, `contracts.manage`, `invoices.manage`.
- **Super Admin:** everything an EDMO Admin has, everywhere, plus `staff.manage`,
  `productCatalog.manage`, `apiKeys.manage`, `settings.manage`.
- **Delegate:** nothing from the role; only their grants. A grant may be scoped to one
  resource (`resourceType` + `resourceId`, e.g. one connector): it satisfies a check for that
  resource or for the list screen, never for another resource. A Client Admin can grant
  anything in their own bundle except `team.manage` (`DELEGATE_GRANTABLE_PERMISSIONS`), and
  never more than they hold themselves: `refusedGrants` lists what an inviter may not hand
  out, and the invite and edit routes refuse with 400 naming each permission.

## How a request is checked

1. `attachUser` loads the user from the session cookie on every request. A disabled or expired
   account, or one whose role this build does not know, gets no `req.user`. During a view-as
   session `req.user` is the client's view (a Client Admin of that institution) and
   `req.realUser` the staff account; `viewAsReadOnly` then refuses every write.
2. `requireAuth` → 401 without a user.
3. `requireInstitutionAccess()` on every `/api/institutions/:institutionId/...` router: tenant
   isolation via `canAccessInstitution` → 403 outside the user's scope, 404 for a bad id.
4. `requirePermission('x')`, or `requireReadWrite({ read, write })` for a whole router (GET and
   HEAD need `read`, everything else `write`) → 403 without the permission.

The list route (`GET /api/institutions`) has no permission: it is filtered to what the user may
see (all, assigned, or their own), and the filter is the isolation.

## Routes and what they require

| Route                                                        | Requires                                                                                |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `POST /api/auth/login`, `POST /api/auth/logout`              | nothing (login is rate-limited)                                                         |
| `GET /api/auth/me`, `POST /api/auth/view-as/end`             | a session                                                                               |
| `GET /api/institutions/portfolio`                            | `portfolio.view`                                                                        |
| `POST /api/institutions/:id/view-as`                         | `institution.viewAs`; the session is then read-only (403 `view_as_read_only` on writes) |
| `GET /api/institutions/:id/onboarding`                       | `institution.view`                                                                      |
| `PATCH /api/institutions/:id/onboarding/steps/:key`          | `institution.manage`                                                                    |
| `POST /api/institutions/:id/onboarding/check`, `.../go-live` | `institution.goLive`                                                                    |
| `GET /api/institutions`                                      | a session; filtered to the user's scope                                                 |
| `POST /api/institutions`                                     | `institutions.create`                                                                   |
| `GET /api/institutions/:id`                                  | tenant access (every screen's shell needs the name)                                     |
| `PATCH /api/institutions/:id`                                | `institution.manage`                                                                    |
| `GET /api/institutions/:id/metrics`                          | `catalog.view`                                                                          |
| `GET /api/institutions/:id/export`                           | `catalog.manage`                                                                        |
| `GET /api/institutions/:id/users`                            | `team.view`                                                                             |
| `POST /api/institutions/:id/users`                           | `clientAdmins.manage`                                                                   |
| `GET /api/institutions/:id/staff`                            | `institution.view`                                                                      |
| `GET /api/institutions/:id/audit`                            | `audit.view`                                                                            |
| `/api/institutions/:id/sources/...` (GET)                    | `catalog.view`                                                                          |
| `/api/institutions/:id/sources/...` (POST, PATCH, DELETE)    | `catalog.manage`                                                                        |
| `/api/institutions/:id/records/...` (GET)                    | `catalog.view`                                                                          |
| `/api/institutions/:id/records/...` (POST, PATCH, DELETE)    | `catalog.verify`                                                                        |
| `/api/institutions/:id/jobs/...`                             | `catalog.view`                                                                          |
| `/api/institutions/:id/connectors/...` (GET)                 | `connectors.view` (scoped to the connector)                                             |
| `/api/institutions/:id/connectors/...` (POST, PATCH, DELETE) | `connectors.manage` (scoped to the connector)                                           |
| `POST /api/institutions/:id/connectors/:cid/approve`         | `connectors.approve`, not the person who configured it where another approver exists    |
| `GET /api/staff`, `POST /api/staff`, `PATCH /api/staff/:uid` | `staff.manage`                                                                          |

Every workspace route is also behind `requireInstitutionAccess()`.
`server/src/routes/institutions.test.ts` and `staff.test.ts` cover the matrix: a Super Admin
everywhere, an EDMO Admin only in assigned institutions (on every workspace router), a Client
Admin only in their own, and a delegate only what their grants say.

## Navigation

The client builds navigation from `hasPermission` with the same tables:

- EDMO staff: Portfolio (always), Requests inbox (`requests.manage`), Product catalog
  (`productCatalog.manage`), EDMO staff (`staff.manage`), Settings (`settings.manage`).
- Inside an institution: Overview (`institution.view`), Products (`products.view`), Usage
  (`usage.view`), Billing and Contract (`billing.view`), Requests (`requests.view`), Sources
  and Review (`catalog.view`), Export (`catalog.manage`), Audit log (`audit.view`). The index route shows the overview when
  allowed, otherwise the first visible screen. Buttons that write (upload, extract, verify, add
  record, edit profile, add Client Admin) are hidden without the matching permission.

## Audit log

Every console action writes an `auditLog` entry: actor (id, name, email, role), institution
(null for EDMO staff management), action, target (`record`, `user`, `institution` or
`session` with an id and label), and the values before and after. Record review actions also
carry the record id, bucket, key and field. Phase 0 logs `login`, `login_failed` (for a known
email), `logout`, `user_create`, `user_update`, `institution_create` and `institution_update`,
beside the catalog actions `edit`, `verify`, `resolve_conflict`, `add`, `delete`, `restore`.
Phase 1 adds `product_enable`, `product_disable` (with the reason), `subscription_update`,
`request_create`, `request_update`, `contract_create`, `contract_amend`,
`product_catalog_update`, `api_key_create`, `api_key_revoke` and `settings_update`. Phase 2
adds `invoice_create`, `invoice_update` and `usage_alert` (written by the console itself, as
the actor "EDMO Admin Console"). Phase 3 adds `invite_create` (also for re-sends),
`invite_accept`, `product_user_create` and `product_user_update`; delegate edits and
revocations are `user_update`. Phase 4 adds `connector_create`, `connector_update`,
`connector_delete`, `connector_run` (every test, dry run and run, with its counts) and
`secret_set` (which credential, never its value). Phase 5 adds `connector_approve` and
`connector_cancel`. Phase 6 adds `checklist_update` (owner, due date, blocker, manual
completion), `go_live_check` (with its simulated results), `go_live`, and `view_as_start` /
`view_as_end`, written to the institution's log with the staff member's name and the
session's length. Nothing is deleted from the log. Client Admins see their institution's log on the Audit log
screen (`GET .../audit`, filterable by action and person, paged by `before`).

## Session security

- JWT in an httpOnly, SameSite=Lax cookie, as before; the user is loaded on every request.
- Login rate limiting, counted in MongoDB (`loginAttempts`, TTL-expired) so every API process
  shares it: `LOGIN_MAX_FAILURES` (5) failed attempts per email and `LOGIN_MAX_FAILURES_PER_IP`
  (30) per address within `LOGIN_WINDOW_MINUTES` (15) → 429 with `Retry-After`. A successful
  sign-in clears the email's count.
- Password rules (`passwordSchema`, shared): at least 10 characters with a letter and a digit,
  not a well-known password. Enforced wherever a password is set.
- The user model is ready for SSO and MFA: `passwordHash` is nullable (an SSO-only account has
  none), `passwordUpdatedAt` and `lastLoginAt` are recorded, and provider identities or an MFA
  subdocument can be added as optional fields without touching existing users.

## Delegates

A Client Admin (or EDMO staff with `team.manage`) invites a delegate from the Team screen:
name, email, a checklist of permissions and an optional end date. The account is created at
once, without a password, so it can be edited or revoked before it is accepted; the email
carries a set-password link that works for `INVITE_TTL_HOURS` (72) and can be re-sent (the
old link stops working). Signing in before the password is set answers 403
`password_not_set`. Revoking disables the account: its next request gets 401, and the
invitation link, if unused, stops working. Edits to grants or the end date apply on the
delegate's next request, since the user is loaded per request.

## Scoped grants in practice

"Invite someone to set this up" on a connector creates a delegate whose only grant is
`connectors.manage` with `resourceType: connector` and `resourceId: <that connector>`.
`hasPermission` lets such a grant pass a list-level check (so the Connectors screen opens)
and a check for that connector, and refuses a check for any other connector or for creating
one (the create route checks against the resource id `__new__`). `listConnectors` filters
the list the same way, so the delegate never even sees the other connectors.

## Migration

`npm run migrate` applies the migrations in `server/src/migrations` that the `migrations`
collection has not recorded yet; `npm run migrate -- --dry-run` prints what would change.
`0001_console_roles` renames `institution_admin` to `client_admin`, fills the new user fields
with their defaults and gives older audit entries a record target. Until it has run, an
account with a pre-console role cannot sign in (503 `migration_required`) and the API logs a
warning at start-up.
