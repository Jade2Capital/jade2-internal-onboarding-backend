#!/usr/bin/env node
/**
 * Smoke test against a running internal system.
 *
 *   npm run smoke
 *   BASE_URL=http://localhost:8090 API_KEY=... npm run smoke
 *
 * Creates a test record, reads it, updates it, then deletes it — leaving the
 * store as it found it (the delete is archived to data/deleted.json).
 */

const BASE = (process.env.BASE_URL || 'http://localhost:8090').replace(/\/$/, '');
const KEY = process.env.API_KEY || process.env.INTERNAL_API_KEY || '';

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  ok    ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name} ${detail}`); }
};

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  return { status: res.status, body: json };
}

console.log(`\nSmoke testing ${BASE}\n`);

if (!KEY) console.log('  note  no API_KEY set — authenticated calls will fail\n');

const health = await call('GET', '/api/health');
check('GET /api/health', health.status === 200, `status ${health.status}`);
if (health.body) {
  console.log(`        records=${health.body.storage?.records} signatures=${health.body.auth?.signatureVerification}`);
  for (const w of health.body.warnings || []) console.log(`        warning: ${w}`);
}

const created = await call('POST', '/api/internal/clients', {
  clientName: 'Smoke Test Client',
  clientEmail: 'smoke@example.com',
  phone: '+1 555 000 0000',
  serviceType: 'brand-activation',
  notes: `Smoke test ${new Date().toISOString()}`,
  paymentStatus: 'paid',
  amountPaid: 12500,
  currency: 'usd',
  stripeSessionId: `cs_smoke_${Date.now()}`,
  source: 'SGC_EXTERNAL_ONBOARDING',
});
check('POST /api/internal/clients', created.status === 201 && Boolean(created.body?.id), JSON.stringify(created.body));

const id = created.body?.id;
if (id) {
  const read = await call('GET', `/api/internal/clients/${id}`);
  check('GET /api/internal/clients/:id', read.status === 200 && read.body.record.id === id);
  check('profile generated', Boolean(read.body?.record?.profile?.serviceLabel), JSON.stringify(read.body?.record?.profile));

  const list = await call('GET', '/api/internal/clients?paymentStatus=paid&limit=5');
  check('GET /api/internal/clients (filtered)', list.status === 200 && list.body.records.some((r) => r.id === id));

  const updated = await call('PUT', `/api/internal/clients/${id}`, {
    internal: { stage: 'Identity Alignment', owner: 'Smoke Runner' },
  });
  check('PUT /api/internal/clients/:id', updated.status === 200 && updated.body.record.internal.stage === 'Identity Alignment');

  const removed = await call('DELETE', `/api/internal/clients/${id}`);
  check('DELETE /api/internal/clients/:id', removed.status === 200 && removed.body.deleted === true);

  const gone = await call('GET', `/api/internal/clients/${id}`);
  check('deleted record is gone', gone.status === 404);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
