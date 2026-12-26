# UGO Pagamentos V2 — isolated Asaas Sandbox (Preview only)

This deployment is **not** Arena production. It uses its own Vercel project,
a dedicated Neon TEST database and the Asaas **Sandbox** base URL.

## HTTP endpoints

- `GET /api/health`: no secrets; confirms isolated read-only DB health and
  whether the authenticated TEST write capability is configured.
- `POST /api/webhook`: Asaas Sandbox authenticated event inbox (Preview only). Requires the `asaas-access-token` header to match `ASAAS_SANDBOX_WEBHOOK_TOKEN` (minimum 32 characters), and durably stores event IDs with idempotency. A `200` confirms receipt/storage **only**, not settlement or a completed checkout. Configure the HTTPS Preview URL and identical token in Asaas Sandbox → Webhooks after deploying and confirming TEST isolation. Never configure UGO Arena PROD here.
- `GET /api/wallets?account=issuer`: operator bearer token required;
  authenticated Asaas issuer-wallet verification.
- `GET /api/customers`: operator bearer token required; returns the unique
  existing Asaas Sandbox customer ID only if unambiguous.
- `POST /api/pix`: operator bearer token required. JSON `action` is one of:
  - `create`: fetches the sole existing Sandbox customer and verifies the issuer
    wallet, transactionally reserves the one synthetic R$100 service in Neon TEST,
    makes **at most one** Asaas POST charge and persists its ID before returning
    the official QR. Repeated requests reuse an existing PENDING charge or fail
    closed if a previous result was uncertain.
  - `get_qr`: operator-authenticated read-only retrieval of the original QR Pix and copia-e-cola for a locally linked charge that Asaas still reports as `PENDING`. Never creates another charge, never returns a payable QR after `RECEIVED`, and never updates a balance. This response contains payment material; keep it out of logs and expose it only to authorized TEST operators.
  - `confirm`: independently reads the registered Asaas charge, locks the
    confirmation locally, sends Sandbox-only payment confirmation and then
    rereads Asaas.
  - `reconcile`: authenticated remote readback and isolated Neon status update,
    without creating a charge or pretending a payout occurred.
  - `recover_create`: one-time guarded recovery only for an uncertain unlinked
    intent, after a fresh authenticated remote lookup proves zero matches.
    HTTP 400 manual-review intents are **not** eligible for this action.
  - `diagnose`: read-only issuer/customer/account check plus remote lookup for
    the currently configured synthetic service. No financial writes.
  - `audit_intents`: read-only inventory of up to 20 Sandbox intents. Queries
    Asaas exclusively for canonical `ugo_pix_test_<32 hex chars>` references;
    older noncanonical synthetic fixtures are counted as skipped. Reports only
    counts of remote matches, absence and ambiguity—no IDs or customer data.
    This audit **never** unlocks retries or rewrites financial state.

  - `prepare_customer`: explicitly operator-triggered Sandbox-only update of the
    **one existing** fictitious payer, when its CPF/CNPJ is absent. Generates a
    checksum-valid synthetic CPF using cryptographic randomness and updates
    that customer's `cpfCnpj` with `notificationDisabled:true` via Asaas
    `PUT /v3/customers/{id}`. It never creates a second customer and
    never returns the synthetic CPF, person data or API credentials. If the
    payer already has a document, it performs no update. No charge, split or
    payout occurs in this action.


All financial routes are **POST**, denied outside `VERCEL_ENV=preview`,
and require `Authorization: Bearer <UGO_TEST_OPERATOR_TOKEN>`.
Never paste a token into a browser URL, GitHub issue or build log.
The operator token is an independent TEST secret; it is not the Asaas key.

## Provider authenticated QR read — opt-in TEST only

The `GET /api/provider-checkout?serviceId=<UUID>` endpoint
accepts the Provider's own Supabase TEST access token in the
`Authorization: Bearer` header (never the operator token).
It verifies the current user with TEST Supabase Auth, selects the assigned
service under that user's RLS, checks the explicit allowlisted service ID,
`ambiente=demo`, BRL, deferred-Pix metadata and final provider evidence.
It then matches the same service/client/provider/amount against Neon TEST
and fetches the existing charge and QR from Asaas **Sandbox**. It returns
no payable QR unless Asaas confirms that the linked charge is still PENDING;
RECEIVED is independently verified, and refunded/cancelled/uncertain or
unlinked charges fail closed. No new Asaas charge, split, payout or service
state write is performed by this route.

**Optional creation (not activated)**: `POST /api/provider-checkout` with JSON
`{"action":"create","serviceId":"<UUID>"}` is independently gated by
`UGO_PROVIDER_PIX_CREATE_ENABLED=1` **on the isolated Sandbox project only**.
It requires the same Provider TEST JWT and real final photo, the precise
service allowlist, the verified Asaas issuer wallet and sole Sandbox customer
with a valid test document and disabled notifications. Within a Neon TEST
transaction it locks the service row and reserves exactly one payment intent
per service. It queries Asaas by exact canonical external reference before
its *single* Sandbox charge POST, then verifies and persists the processor
payment ID before returning the official QR. Any ambiguous result retains a
non-retryable `unknown_processor_result` intent; known 4xx require manual
review. Split and payout are never performed. The opt-in variable is **not
configured** by this PR's release code and remains disabled until E2E
authorization and regression tests have passed. The Provider UI also requires
the separate Preview-only `VITE_FLAG_PIX_PROVIDER_ISSUE_PREVIEW=true` opt-in.
Neither flag alone grants service authorization or creates a charge.

Additional **Preview-only**, opt-in environment values (never PROD):

- `UGO_PROVIDER_PIX_READ_ONLY_ENABLED=1`
- `UGO_TEST_SUPABASE_PUBLISHABLE_KEY` (the publishable key of the **exact**
  Supabase TEST project `tmossnqfwfwjrtzwcbmm`, not service-role)
- `UGO_PIX_APPROVED_PILOT_SERVICE_IDS` (comma-separated explicit TEST service UUIDs)
- `UGO_PIX_ALLOWED_CLIENT_ORIGINS` (exact HTTPS Preview origins, no wildcard)
- `VITE_UGO_PIX_SANDBOX_API_BASE_URL` (public base URL, **only on client Preview**,
  together with its existing opt-in deferred Pix flags)

Browser callers send their existing Provider JWT, never the operator secret.
With the above settings missing, the route intentionally returns 503.
This is **not** a new charge creation API: a real service still needs
an independently reviewed, idempotent TEST charge-creation and webhook-to-app
reconciliation path before `UGO PIX SANDBOX E2E — PASS` can be claimed.
The existing `POST /api/pix` remains operator-only and limited to the
historical single synthetic R$100 fixture.

## Isolated Preview-only environment

- `UGO_PAYMENTS_TEST_ONLY=1`
- `UGO_TEST_OPERATOR_TOKEN` (secret)
- `UGO_NEON_TEST_READONLY_URL` (restricted role, health)
- `UGO_NEON_TEST_WRITE_URL` (restricted TEST-only role; never PROD)
- `UGO_NEON_TEST_EXPECTED_HOST` (exact Neon hostname, without scheme/port/path; required for remote connections)
- `UGO_NEON_TEST_ALLOW_LOCAL=true` only for an explicit loopback/socket development exception; it never relaxes a remote host or TLS check
- Both remote URLs must use PostgreSQL, database `neondb`, and `sslmode=require`, `verify-full` or `verify-ca`; host/query overrides are rejected before `pg.Client` connects
- `UGO_PIX_TEST_SERVICE_ID` (synthetic Faxina fixture, exactly R$100)
- `ASAAS_SANDBOX_API_KEY` (secret)
- `ASAAS_SANDBOX_WEBHOOK_TOKEN` (separate secret, identical to the Sandbox webhook authentication token; Preview only)
- `UGO_ASAAS_ISSUER_WALLET_ID` (validated with authenticated Asaas API)

There is **no** provider wallet, no external Asaas Split, no provider payout,
no escrow release and no production payment flow. The local 85/15 allocation
is only a projection based on Asaas's proven net value once `RECEIVED`.

## Fail-closed financial behavior

The Neon `payment_intents` table has unique constraints by TEST service and
external reference. Creation locks `test_services` before inserting the
reservation. On a timeout, unexpected response, failed save or ambiguous POST,
the intent is `unknown_processor_result`; **do not blindly retry**. Inspect
the Asaas Sandbox account for that external reference and reconcile under
operator control. A confirmed payment is not proof of external Split settlement.

The production main branch, Arena PROD and all real balances remain untouched.
Run the full test suite and complete authenticated Asaas/Neon E2E before claiming
`UGO PIX SANDBOX E2E — PASS`. Reconciliation markers written here are local
verification events, not evidence that an Asaas webhook was received.

## Current launch blockers

- The sole Sandbox payer has no CPF/CNPJ recorded. The `create` preflight now
  returns `payer_document_missing` before making a charge POST; update the
  **existing** payer with authorized data before requesting a new payment.
  This does not independently establish the original HTTP 400 cause.
- The 2026-11-07 HTTP 400 validation response must be retrieved from the
  authenticated Asaas request log (ticket #1994492).
- Do not reset the outstanding `manual_review` intent or infer that the older
  synthetic `creating` rows are actual Asaas charges.
- A real 85/15 external Split requires an independently verified recipient
  Asaas wallet; this single-wallet endpoint intentionally never includes a
  `split` array or transfers money to a provider.
- Per Asaas Split documentation, `percentualValue` is calculated on the
  **net** payment amount, and undistributed net stays in the issuing account.
  Native Split is automatic on receipt and **does not** provide a configurable
  payout release date or proof of escrow.

## Sandbox customer without a second real CPF

Asaas officially permits fictitious data in its Sandbox for homologation:
https://docs.asaas.com/docs/aprovação-de-contas

To update a customer without creating a duplicate, Asaas documents:
https://docs.asaas.com/reference/atualizar-cliente-existente

The authenticated `prepare_customer` action is explicitly isolated to a
Vercel **Preview** deployment, `UGO_PAYMENTS_TEST_ONLY=1`, and the private
operator bearer token. It is not called from `create`. It cannot be invoked by
the public Cliente or Provedor apps.

**Run only in the authorized TEST Preview:** request `POST /api/pix` with
`{"action":"prepare_customer"}` and the existing operator bearer token.
Never put that token in URL parameters, source files, tickets, chat, or logs.
Verify with the read-only `diagnose` action afterward.

This does not make the outstanding rejected Pix charge safe to retry.
Run `audit_intents` in TEST and obtain the historical Asaas HTTP 400 request
details before operator reconciliation. The Sandbox-only generated CPF is
not a real person's identity and must never be migrated to production.

## Independent received Pix evidence (read-only)

For a TEST payment intent already marked `received` and linked to an Asaas
Sandbox payment ID, the authenticated operator can issue
`POST /api/pix` with `{"action":"verify_received"}` **only in Preview**.
This performs a single Asaas `GET /v3/payments/{id}` and requires the
canonical test service, external reference, customer, billing type, R$ 100
gross amount and processor's `RECEIVED` status with exactly the locally
recorded net amount. It does not call `POST /payments`, confirm a payment,
update Neon, issue a Pix code, or transfer funds.

Sanitized response fields distinguish `paymentVerified` from
`pixQrProofPresent:false`, `e2ePass:false`,
`splitSettled:false`, and `providerPaid:false`; they do **not** assert
Pix E2E completion. Handle mismatches without retries. Keep the API bearer
token private; never paste it into tickets, messages or version control.

## Provider-presented Pix QR after the work ends (Uber-like UX)

The provider does **not** request payment before finishing the service. The future
authenticated app integration must use the following sequence:

1. Provider marks assigned service as completed. Backend verifies assignment,
   server-side price, currency and finalized status; only then enables checkout.
2. A trusted backend atomically reserves one charge per service and creates
   a Pix charge **in Sandbox only** (or reuses an existing pending charge).
   No operator bearer token or Asaas key may be included in app code.
3. Server retrieves Asaas `GET /v3/payments/{paymentId}/pixQrCode`.
   Provider's phone displays the official QR plus copy-and-paste code and
   amount. The customer scans it with a banking app. Do not show QR for
   already-received, expired, cancelled, or otherwise uncertain charges.
4. Provider sees `Aguardando pagamento` until authenticated reconciliation
   confirms the processor's payment status. Manual customer confirmation is
   **not** trusted as proof.
5. Asaas `PAYMENT_RECEIVED` webhook is authenticated, durably persisted and
   processed with a fresh server-to-server Asaas GET, checking amount, service
   reference, payer and payment ID. Use authenticated status polling as a
   recovery path if webhooks are delayed. Duplicate events must be harmless.
6. Once confirmed, hide the QR and show `Pagamento recebido` to both
   provider and customer. Settlement/payout/split remain separate operations.

`src/mvp/ProviderPixAfterService.tsx` is the **presentation-only** component for
the provider's phone, driven by trusted server-derived props. It has no
payment network calls and is not yet mounted in the production provider app.
The existing `POST /api/pix` action `get_qr` is operator-only for the
isolated single-fixture Preview harness; **do not expose its bearer token
directly to mobile or browser clients**.

Remaining before production-like E2E: dedicated provider-authenticated API
with real service ownership enforcement, backend session verification,
webhook event worker wiring, synchronized client/provider paid state,
Preview deploy, and test coverage of concurrency, expired QR, delayed
webhooks and idempotency. No external provider Split or automatic payout
has been demonstrated. Do not merge into Arena PROD merely because the
Sandbox confirmation of the 9 November payment succeeded.

## Authenticated webhook reconciliation (isolated TEST operator)

After configuring `ASAAS_SANDBOX_WEBHOOK_TOKEN` in Preview (the token must match
the one configured in Asaas Sandbox), the `POST /api/webhook` route stores
events durably. A stored event **is not evidence of a settled payment**.

To process a known stored receipt, call `POST /api/pix` server-to-server with
the independent operator bearer credential and JSON
`{"action":"process_webhook","eventId":"<exact Asaas event ID>"}`.
This action:

- Locks the durable inbox event and limits supported kinds to
  `PAYMENT_RECEIVED` and `PAYMENT_CONFIRMED`;
- Requires the event payment ID to match the one linked canonical R$100 fixture;
- Independently GETs Asaas Sandbox, verifying customer, reference, amount and
  status before updating Neon TEST within a transaction;
- Deduplicates events and rolls back if Asaas has not confirmed the status;
- Never creates a charge, confirms a synthetic payment, performs an Asaas Split,
  or disburses money.

This is still an **operator-only** single-fixture TEST step. It is NOT yet an
automatic queued webhook worker, a client/provider-authenticated endpoint, or
a completed production flow. Do not expose operator credentials to browsers.
The next integration must provide a secure background processor with bounded
retries, monitoring and independent user-facing paid-status synchronization.
