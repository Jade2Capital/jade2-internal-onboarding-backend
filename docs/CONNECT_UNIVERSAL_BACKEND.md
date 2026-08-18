# Connecting the universal backend

The universal backend (`jade2-engine`) pushes a client here the moment a payment
is confirmed. Wiring the two together is four environment variables and one test
request.

---

## 1. Deploy this service and note its URL

For example `https://jade2-internal.onrender.com`, or
`http://localhost:8090` while testing both services on one machine.

## 2. Share a key and a secret

Generate both once:

```bash
node -e "console.log('KEY   ', require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('SECRET', require('crypto').randomBytes(32).toString('hex'))"
```

**On this service:**

```
INTERNAL_API_KEY=<KEY>
SIGNING_SECRET=<SECRET>
SIGNATURE_MAX_AGE_SECONDS=300
```

**On the universal backend:**

```
INTERNAL_CONNECTOR=http
INTERNAL_API_URL=https://jade2-internal.onrender.com/api/internal/clients
INTERNAL_API_KEY=<KEY>
INTERNAL_SIGNING_SECRET=<SECRET>
INTERNAL_TIMEOUT_MS=10000
INTERNAL_RETRIES=3
```

The key authenticates the caller; the secret proves the body was not tampered
with in transit. Both services must hold identical values.

`INTERNAL_API_URL` may point at `/api/internal/clients` or
`/api/internal/onboarding` — the two are the same handler.

## 3. What arrives

The universal backend sends its envelope:

```json
{
  "event": "onboarding.paid",
  "sentAt": "2026-08-18T21:04:11.482Z",
  "division": "sgc",
  "source": "website",
  "submission": {
    "id": "sub_lz8k3f2a_9c1d4e",
    "clientName": "Aurora Studios",
    "clientEmail": "hello@aurorastudios.com",
    "phone": "+1 555 222 3344",
    "serviceType": "brand-activation",
    "notes": "Launching a new label in the spring.",
    "payment": { "status": "paid", "amountTotal": 12500, "currency": "usd", "sessionId": "cs_live_abc" }
  },
  "payment": { "provider": "stripe", "status": "paid", "amountTotal": 12500, "currency": "usd", "sessionId": "cs_live_abc" },
  "engine": { "name": "jade2-engine", "version": "1.0.0" }
}
```

This service flattens it into a ClientRecord:

| Envelope field | Stored as |
|---|---|
| `submission.clientName` | `clientName` |
| `submission.clientEmail` | `clientEmail` (lowercased) |
| `submission.phone` | `phone` |
| `submission.serviceType` | `serviceType` |
| `submission.notes` | `notes` |
| `payment.status` | `payment.status` |
| `payment.amountTotal` | `payment.amount` (integer cents) |
| `payment.currency` | `payment.currency` |
| `payment.sessionId` | `payment.stripeSessionId` |
| `submission.source` | `source` → `SGC_EXTERNAL_ONBOARDING:website` |
| `division` | `division` |
| `submission.id` | `externalId` (the idempotency key) |
| `submission.extra` + `event` | `extra` |

Top-level `payment` wins over `submission.payment` — the payment event is the
authoritative one.

A flat body works identically, so curl and internal scripts need no envelope:

```json
{ "clientName": "…", "clientEmail": "…", "phone": "…", "serviceType": "…",
  "notes": "…", "paymentStatus": "paid", "amountPaid": 12500,
  "currency": "usd", "stripeSessionId": "cs_live_abc",
  "source": "SGC_EXTERNAL_ONBOARDING" }
```

## 4. Duplicates are handled for you

The universal backend retries failed deliveries, and a subscription renewal
reuses the same submission. Neither creates a second client:

- Same `submission.id` (`externalId`) → the existing record is **updated**
- Same Stripe session id → the existing record is **updated**

A create returns `201` with `"created": true`; a dedupe returns `200` with
`"created": false, "updated": true`. Both carry the record id, so the caller
never has to care which happened.

## 5. Test the link

Fake a delivery from the universal backend, signature and all:

```bash
BASE=https://jade2-internal.onrender.com
KEY=<INTERNAL_API_KEY>
SECRET=<SIGNING_SECRET>

BODY='{"event":"onboarding.paid","division":"sgc","submission":{"id":"sub_test_001","clientName":"Link Test","clientEmail":"link@example.com","phone":"5551234567","serviceType":"brand-activation","notes":"connection test","source":"website","payment":{"status":"paid","amountTotal":12500,"currency":"usd","sessionId":"cs_test_link"}},"payment":{"status":"paid","amountTotal":12500,"currency":"usd","sessionId":"cs_test_link"}}'

SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $2}')

curl -X POST "$BASE/api/internal/clients" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $KEY" \
  -H "x-jade2-signature: $SIG" \
  -H "x-jade2-timestamp: $(( $(date +%s) * 1000 ))" \
  -d "$BODY"
```

`201` with a `cli_…` id means the link is live. Then run a real test payment
through the website and confirm the client appears:

```bash
curl -H "x-api-key: $KEY" "$BASE/api/internal/clients?limit=5"
```

## 6. When a delivery fails

The universal backend retries three times with backoff, then logs
`internal.push.unresolved` with the client's email — the payment still
succeeded and the notification email still went out; only this write failed.

Replay it from the universal backend once this service is healthy:

```bash
curl -X POST https://<universal-backend>/api/internal/onboarding \
  -H "Content-Type: application/json" -H "x-api-key: $ENGINE_API_KEY" \
  -d '{"submissionId":"sub_lz8k3f2a_9c1d4e","event":"onboarding.paid"}'
```

Because of the `externalId` dedupe, replaying a delivery that actually did land
updates the record instead of duplicating it. Replaying is always safe.

## 7. Checklist

- [ ] Both services hold the same `INTERNAL_API_KEY`
- [ ] Both hold the same signing secret (`SIGNING_SECRET` here,
      `INTERNAL_SIGNING_SECRET` there)
- [ ] `INTERNAL_CONNECTOR=http` on the universal backend
- [ ] `INTERNAL_API_URL` includes the full path, ending `/api/internal/clients`
- [ ] `GET /api/health` here reports `signatureVerification: true`
- [ ] The signed curl above returns `201`
- [ ] A real test payment produces a record within seconds
- [ ] `DATA_DIR` points at a persistent disk if you are on Render
