# Running locally

## First run

```bash
cd jade2-internal
npm install
cp .env.example .env
```

Open `.env` and set one value:

```bash
# Generate a key
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

```
INTERNAL_API_KEY=<paste it here>
```

Start it:

```bash
npm start
```

```
{"ts":"…","level":"info","service":"jade2-internal","msg":"storage.initialised","driver":"json"}
{"ts":"…","level":"info","service":"jade2-internal","msg":"server.listening","port":8090}
```

Confirm:

```bash
curl localhost:8090/api/health
```

## Create your first record

```bash
export KEY=$(grep INTERNAL_API_KEY .env | cut -d= -f2)

curl -X POST localhost:8090/api/internal/clients \
  -H "Content-Type: application/json" -H "x-api-key: $KEY" \
  -d '{"clientName":"Test Client","clientEmail":"test@example.com",
       "phone":"5551234567","serviceType":"brand-activation",
       "notes":"First record","paymentStatus":"paid","amountPaid":12500,
       "currency":"usd","stripeSessionId":"cs_test_001"}'

curl -H "x-api-key: $KEY" localhost:8090/api/internal/clients
```

The record is now in `data/clients.json` — open it, it is readable JSON.

## Whole-service check

```bash
npm run smoke
```

Creates a record, reads it, filters for it, updates it, deletes it, and confirms
the delete. Six checks; all should print `ok`.

## While developing

```bash
npm run dev      # restarts on save
LOG_LEVEL=debug npm start
```

## Data files

| File | What it is |
|---|---|
| `data/clients.json` | Every live record. Safe to read; edit only with the service stopped. |
| `data/deleted.json` | Deleted records, with a `deletedAt` stamp. |
| `data/backups/` | Written by `npm run backup`. |

```bash
npm run backup
# → data/backups/clients-2026-08-18T21-04-11-482Z.json
```

Worth a cron entry once real clients are in there:

```
0 2 * * * cd /path/to/jade2-internal && npm run backup
```

## Talking to it from another machine on your network

```
ALLOWED_ORIGINS=http://192.168.1.50:5500
```

Then reach it at `http://<your-lan-ip>:8090`. Do not port-forward this service
to the public internet — it holds client contact details and payment history.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `401 unauthorized` | Missing or wrong `x-api-key`. |
| `403 forbidden` | `SIGNING_SECRET` is set here but the signature didn't match, or the sender's clock is off by more than `SIGNATURE_MAX_AGE_SECONDS`. |
| `422 validation_failed` | `error.details.fields` names each bad field. |
| Boot fails with `config.fatal` | The log line names the variable to fix. |
| `EADDRINUSE` | Port 8090 is taken — set `PORT=8091`. |
| `clients.json contained invalid JSON` | The file was hand-edited badly. It is moved to `clients.json.corrupt-<timestamp>`; restore from `data/backups/`. |
