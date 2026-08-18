# Jade 2 Capital — Internal Onboarding System

A standalone Node.js backend. It receives onboarding data from the universal
backend, validates and stores it, generates an internal client profile for each
record, and serves those records to internal systems.

**Internal only.** No public front-end talks to this service. No HTML, CSS, or
browser code is in this repository.

```
Jade 2 Capital site ──▶ universal backend ──▶ THIS SERVICE ──▶ internal tools
                         (payments, email)      (store + profile)
```

## Requirements

Node.js 20 or newer. Nothing else — no database server, no build step.

## Run it locally

```bash
npm install
cp .env.example .env      # then set INTERNAL_API_KEY
npm start
```

The service starts on `http://localhost:8090` and writes records to
`./data/clients.json`.

```bash
curl localhost:8090/api/health
```

`npm run dev` restarts on file changes. `npm run smoke` exercises the full CRUD
path against a running instance. `npm run backup` copies the store to
`data/backups/`. `npm run verify` runs 64 checks over every endpoint and branch
in-process — point `DATA_DIR` at a throwaway folder when you do:

```bash
INTERNAL_API_KEY=verify-key-verify-key-verify-key SIGNING_SECRET=verify-secret \
  DATA_DIR=./data/verify npm run verify
```

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Service status. Public — no key needed. |
| POST | `/api/internal/clients` | Create a record from the universal backend or any internal caller. |
| POST | `/api/internal/onboarding` | Alias of the above, so the universal backend's connector can post to either path. |
| GET | `/api/internal/clients` | List with filtering, search, sorting, pagination. |
| GET | `/api/internal/clients/:id` | One record. |
| PUT | `/api/internal/clients/:id` | Update a record. |
| DELETE | `/api/internal/clients/:id` | Delete a record (a copy is kept in `data/deleted.json`). |
| GET | `/api/internal/clients-modules` | Same records, shaped for an internal client workspace. |
| GET | `/api/internal/stats` | Counts by status, service, and division, plus paid revenue. |

Everything under `/api/internal/` requires `x-api-key: $INTERNAL_API_KEY`
(or `Authorization: Bearer $INTERNAL_API_KEY`).

### Create

```bash
curl -X POST http://localhost:8090/api/internal/clients \
  -H "Content-Type: application/json" \
  -H "x-api-key: $INTERNAL_API_KEY" \
  -d '{
    "clientName": "Aurora Studios",
    "clientEmail": "hello@aurorastudios.com",
    "phone": "+1 555 222 3344",
    "serviceType": "brand-activation",
    "notes": "Launching a new label in the spring.",
    "paymentStatus": "paid",
    "amountPaid": 12500,
    "currency": "usd",
    "stripeSessionId": "cs_live_abc123",
    "source": "SGC_EXTERNAL_ONBOARDING"
  }'
```

```json
{ "ok": true, "created": true, "id": "cli_lz8k3f2a_7b91c4", "record": { … } }
```

`amountPaid` is in **integer cents** — 12500 is $125.00.

The same endpoint also accepts the universal backend's envelope
(`{ event, division, submission: {…}, payment: {…} }`) and flattens it, so
`INTERNAL_API_URL` over there can point straight here with no adapter.

### List and filter

```bash
# Everything
curl -H "x-api-key: $KEY" localhost:8090/api/internal/clients

# Paid brand-activation clients from August, newest first
curl -H "x-api-key: $KEY" \
  "localhost:8090/api/internal/clients?serviceType=brand-activation&paymentStatus=paid&from=2026-08-01&to=2026-08-31"

# Free-text search across name, email, phone, notes, and owner
curl -H "x-api-key: $KEY" "localhost:8090/api/internal/clients?q=aurora"
```

Query parameters: `serviceType`, `paymentStatus`, `division`, `source`, `stage`,
`from`, `to`, `q`, `sort` (`newest` | `oldest` | `name`), `limit` (max 500),
`offset`, `includeArchived`.

### Update

Send only what changes. Staff-owned fields live under `internal`:

```bash
curl -X PUT localhost:8090/api/internal/clients/cli_lz8k3f2a_7b91c4 \
  -H "Content-Type: application/json" -H "x-api-key: $KEY" \
  -d '{"internal":{"stage":"Identity Alignment","owner":"J. LaFleur","internalNotes":"Kickoff booked."}}'
```

## The ClientRecord

```jsonc
{
  "id": "cli_lz8k3f2a_7b91c4",
  "clientName": "Aurora Studios",
  "clientEmail": "hello@aurorastudios.com",
  "phone": "+1 555 222 3344",
  "serviceType": "brand-activation",
  "notes": "Launching a new label in the spring.",

  "payment": {
    "status": "paid",              // pending | paid | failed | refunded | cancelled | unknown
    "amount": 12500,               // integer cents
    "currency": "usd",
    "stripeSessionId": "cs_live_abc123"
  },

  "source": "SGC_EXTERNAL_ONBOARDING",
  "division": "sgc",
  "externalId": "sub_lz8k…",       // the universal backend's submission id
  "extra": {},                     // division-specific passthrough

  "internal": {                    // owned by staff, never by the payload
    "stage": "Formal Onboarding",
    "owner": "",
    "tags": [],
    "internalNotes": "",
    "archived": false
  },

  "profile": {                     // generated on every write
    "slug": "aurora-studios",
    "initials": "AS",
    "divisionLabel": "SGC",
    "serviceLabel": "Brand Activation",
    "category": "Brand Identity & Doctrine",
    "engagementType": "one-time",
    "priority": "urgent",
    "expectedDeliverables": ["Full brand assessment", "Logo", "…"],
    "amountFormatted": "$125.00",
    "revenueType": "one-time",
    "isActiveClient": true,
    "nextActions": ["Review the intake notes…", "…"],
    "contact": { "email": "…", "phone": "…", "preferred": "phone-or-email" },
    "intakeSummary": "Aurora Studios purchased Brand Activation and payment is confirmed. …",
    "generatedAt": "2026-08-18T21:04:11.482Z"
  },

  "createdAt": "2026-08-18T21:01:55.201Z",
  "updatedAt": "2026-08-18T21:04:11.482Z"
}
```

`profile` is derived, never stored input — it is rebuilt on every create and
update, so it can't drift from the fields it summarises.

## Folder structure

```
jade2-internal/
├─ package.json            npm install / npm start — nothing else to configure
├─ render.yaml             Render blueprint, including the persistent disk
├─ .env.example            every variable the service reads
├─ README.md
├─ data/                   clients.json + deleted.json (git-ignored)
├─ docs/
│  ├─ RUN_LOCALLY.md
│  └─ CONNECT_UNIVERSAL_BACKEND.md
├─ scripts/
│  ├─ smoke.js             end-to-end check against a running instance
│  ├─ verify.js            64-check test harness, runs in-process
│  └─ backup.js            timestamped copy of the store
└─ src/
   ├─ server.js            boot, config audit, graceful shutdown
   ├─ app.js               express assembly, CORS, JSON body + raw body
   ├─ config/
   │  ├─ index.js          env parsing and validation
   │  └─ logger.js         structured JSON logging with redaction
   ├─ routes/
   │  ├─ index.js          router composition
   │  ├─ clients.routes.js CRUD endpoints
   │  └─ health.routes.js
   ├─ controllers/
   │  ├─ clients.controller.js
   │  └─ health.controller.js
   ├─ services/
   │  ├─ profile.service.js       internal client profile generator
   │  └─ storage/
   │     ├─ index.js              driver registry
   │     └─ json.store.js         atomic JSON file store
   ├─ models/
   │  └─ clientRecord.model.js    schema, validation, normalisation
   ├─ middleware/
   │  ├─ auth.js                  API key + HMAC signature
   │  ├─ requestId.js             correlation id + access log
   │  └─ errorHandler.js          one response envelope for the whole API
   └─ utils/
      ├─ errors.js  asyncHandler.js  ids.js  sanitize.js  atomicFile.js
```

Layering rule: **routes** hold no logic, **controllers** never touch storage
internals, **services** never know about HTTP.

## Adding a division

Two extension points, neither of which touches the core:

1. **Service definitions** — `src/services/profile.service.js`, `SERVICE_CATALOG`.
   Add an entry and that service gets a proper label, category, engagement type,
   and deliverables list. Unknown services still work, with defaults.
2. **Division labels** — same file, `DIVISION_LABELS`.

Records already carry a `division` field and an open `extra` object, so a new
division can post to the same endpoint on day one and filter with
`?division=kth-lab-motion`.

## Storage

One JSON file, held in memory, written atomically (temp file + rename, so a
crash mid-write can't corrupt it), with writes serialised so concurrent requests
can't clobber each other. Deletes are archived to `data/deleted.json`.

This is the right choice up to a few thousand records on a single instance. Move
to SQLite or Postgres when you need more than one instance or full-text search
at scale: implement the same nine methods as `JsonStore` — `init`, `create`,
`get`, `findByExternalId`, `findBySessionId`, `list`, `update`, `remove`,
`stats` — register it in `src/services/storage/index.js`, and set
`STORAGE_DRIVER`. No controller changes.

## Deploy on Render

Push this folder to GitHub, then Render → **New → Web Service**:

- Build command: `npm install`
- Start command: `npm start`
- Health check path: `/api/health`

**Attach a disk, or you will lose your data.** Render's filesystem is wiped on
every deploy and restart. Add a disk (Settings → Disks) mounted at `/var/data`
and set `DATA_DIR=/var/data`. The included `render.yaml` does this for you if you
deploy via Blueprint. A disk requires a paid instance type; on the free tier,
use Postgres instead of the JSON store.

Set these environment variables in the Render dashboard:

```
NODE_ENV=production
DATA_DIR=/var/data
INTERNAL_API_KEY=<generate a 32+ character random string>
SIGNING_SECRET=<same value as the universal backend's INTERNAL_SIGNING_SECRET>
```

Then point the universal backend at it — see
[`docs/CONNECT_UNIVERSAL_BACKEND.md`](docs/CONNECT_UNIVERSAL_BACKEND.md).

## Security

- Every `/api/internal/` route requires the API key; comparison is constant-time.
- If `SIGNING_SECRET` is set, signed requests must carry a valid
  `x-jade2-signature` over the raw body and a timestamp within
  `SIGNATURE_MAX_AGE_SECONDS`, which blocks replays.
- Client records are personal data. Keep the service on a private network or
  behind a VPN, keep `ALLOWED_ORIGINS` tight, and never commit `data/`.
- The service refuses to boot in production without a usable `INTERNAL_API_KEY`.
