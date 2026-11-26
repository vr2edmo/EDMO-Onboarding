# Console-to-product APIs

The console and EDMO's products talk through three versioned REST APIs under `/api/v1`.
Products authenticate with per-product API keys; the console authenticates to products with
signed webhooks. The OpenAPI files in [`openapi/`](openapi/) are the contract for the product
teams after handoff.

| API          | Direction                                              | Phase | Spec                                                   |
| ------------ | ------------------------------------------------------ | ----- | ------------------------------------------------------ |
| Entitlements | Product reads from the console; console pushes changes | 1     | [openapi/entitlements.yaml](openapi/entitlements.yaml) |
| Usage        | Product sends usage events to the console              | 2     | _added in Phase 2_                                     |
| Provisioning | Console sends standalone product users to the product  | 3     | _added in Phase 3_                                     |

## Authentication

- **Product API keys** look like `edmo_<productKey>_<secret>` and are sent as
  `Authorization: Bearer …`. A Super Admin creates, lists and revokes them on the Product
  catalog screen (`POST/GET/DELETE /api/products/:id/keys`). The console stores only a SHA-256
  hash; the secret is shown once at creation. A key is bound to one product: it can read that
  product's entitlements and nothing else. Revocation takes effect on the next request.
- **Webhooks from the console** carry `X-EDMO-Event` and `X-EDMO-Signature: sha256=<hex>`, the
  HMAC-SHA256 of the raw body with the product's webhook secret (set per product; the seed
  generates one). Verify the signature over the exact bytes before trusting the body.
  `server/src/services/webhooks.ts` has both the sender and a reference verifier.

## Entitlements (Phase 1)

`GET /api/v1/entitlements` lists every institution that has, or had, the product with its
status (`active`, `paused`, `ended`), deployment mode, CRM name, enabled sub-features and the
contract line's volume and term. Rates and prices never leave the console.
`GET /api/v1/entitlements/:institutionId` returns one.

After every change (a Client Admin toggling the product, a deployment-mode or sub-feature
change, or a contract amendment that adds or removes the product) the console POSTs
`entitlement.changed` with the same shape to the product's webhook URL and records the
attempt (`webhookDeliveries`, shown on the Product catalog screen). Delivery is best effort,
without retries: a product should treat the webhook as a nudge and the GET as the truth, and
poll it on a schedule.

Rule for products: process work for an institution only while `active` is `true`.

## Usage (Phase 2)

`POST /api/v1/usage/events` takes up to 1,000 events, each with an `idempotencyKey` unique
per product, the `institutionId` (from the entitlements API), a `quantity` in billable
units, `occurredAt` and an optional opaque `reference`. The answer says how many events were
`accepted`, how many were `duplicates` (already recorded under that key: a retry) and which
were `rejected` (an institution with no subscription to the product). A batch where every
event was rejected answers 422.

Accepted events are written once (`usageEvents`, unique on product + key), added to the
daily totals (`usageDaily`, one row per institution, product and UTC day) and compared with
the institution's current contract line. At 80% and at 100% of the contracted volume the
console notifies the Client Admins and the assigned EDMO Admins in-app and by email, once per
threshold per contract line (a renewal or amendment with a new line starts a new term).

Rules for products: send usage in business units, never tokens; keep sending past the
contracted volume (overage is the console's concern, not the product's); retry a failed batch
with the same keys.

## Provisioning (Phase 3)

The one API the **product implements**. A Super Admin sets each product's `provisioningUrl`
in the catalog. When a Client Admin adds, edits, deactivates or reactivates a user of a
standalone product on the Team screen, the console calls `POST {provisioningUrl}/users`
(create; the product answers with its own `id`) or `PATCH {provisioningUrl}/users/{id}`
(update, including `status: deactivated`), signed like the webhooks. The outcome is kept on
the console's record (`synced`, `failed` with the error) and a failed push can be retried.
Users of CRM-embedded products are never provisioned.

## The stub product service

`npm run dev` also starts `server/src/stub-product`, one process that plays all five
products for the demo:

- `npm run seed` gives every product an API key named "Stub product service" and a webhook
  URL `http://localhost:4100/webhooks/<productKey>`, and writes the secrets to
  `storage/stub-product-keys.json` (gitignored). The stub reads that file.
- It polls `GET /api/v1/entitlements` for every product (`STUB_POLL_MS`, 15 s) and receives
  the console's webhooks, verifying the signature.
- `GET http://localhost:4100/state` shows what each product believes about each institution;
  `GET http://localhost:4100/log` lists every change it saw, newest first, with whether it
  came from a webhook, a poll or a usage send.
- Every `STUB_USAGE_MS` (60 s) it sends a few usage events for each institution where the
  product is active, so turning a product off visibly stops its usage.
- It implements the provisioning API at `/provisioning/<productKey>/users`, keeps the users
  in memory (`/state` lists them) and logs every call.

## Requests → CRM (disabled)

A Super Admin can enable "Forward requests to CRM" on the Settings screen with a webhook URL.
When on, every new client request is POSTed as `request.created` with the same signature
scheme (secret generated per installation, stored in `settings`). It is off by default and
stays off until EDMO's CRM integration exists.
