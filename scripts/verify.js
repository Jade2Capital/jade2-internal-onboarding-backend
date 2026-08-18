#!/usr/bin/env node
/**
 * Full verification harness — 64 checks across every endpoint and branch.
 *
 *   INTERNAL_API_KEY=verify-key-verify-key-verify-key \
 *   SIGNING_SECRET=verify-secret \
 *   DATA_DIR=./data/verify \
 *   npm run verify
 *
 * Boots the app in-process on port 8796 against a throwaway DATA_DIR, so it
 * never touches your real records. Point DATA_DIR somewhere disposable.
 */

import crypto from 'node:crypto';
import { initStore } from '../src/services/storage/index.js';
import { createApp } from '../src/app.js';

const PORT = 8796;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = process.env.INTERNAL_API_KEY;
const SECRET = process.env.SIGNING_SECRET;

await initStore();
const server = createApp().listen(PORT, () => {});
await new Promise((r) => setTimeout(r, 200));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name} ${detail}`); }
};

async function call(method, path, { body, headers = {}, key = KEY } = {}) {
  const raw = body === undefined ? undefined : JSON.stringify(body);
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'x-api-key': key } : {}), ...headers },
    body: raw,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  return { status: res.status, body: json };
}

const flatClient = {
  clientName: 'Aurora Studios',
  clientEmail: 'Hello@AuroraStudios.example',
  phone: '+1 (555) 222-3344',
  serviceType: 'brand-activation',
  notes: 'Launching a new label in the spring.',
  paymentStatus: 'paid',
  amountPaid: 12500,
  currency: 'usd',
  stripeSessionId: 'cs_test_aurora',
  source: 'SGC_EXTERNAL_ONBOARDING',
};

console.log('\n— health —');
{
  const r = await call('GET', '/api/health', { key: null });
  check('GET /api/health is public', r.status === 200 && r.body.service === 'jade2-internal');
  check('health reports storage + auth', Boolean(r.body.storage?.driver) && r.body.auth?.apiKeyRequired === true);

  const root = await call('GET', '/', { key: null });
  check('GET / lists endpoints', root.status === 200 && Array.isArray(root.body.endpoints));
}

console.log('\n— create (flat payload) —');
let auroraId = null;
{
  const r = await call('POST', '/api/internal/clients', { body: flatClient });
  auroraId = r.body?.id;
  check('POST → 201 with id', r.status === 201 && typeof auroraId === 'string', JSON.stringify(r.body));

  const rec = r.body.record;
  check('email normalised to lowercase', rec.clientEmail === 'hello@aurorastudios.example');
  check('phone cleaned', rec.phone === '+1 (555) 222-3344');
  check('payment nested correctly',
    rec.payment.status === 'paid' && rec.payment.amount === 12500 && rec.payment.currency === 'usd' &&
    rec.payment.stripeSessionId === 'cs_test_aurora', JSON.stringify(rec.payment));
  check('source preserved', rec.source === 'SGC_EXTERNAL_ONBOARDING');
  check('createdAt + updatedAt set', Boolean(rec.createdAt && rec.updatedAt));
  check('profile generated', rec.profile?.serviceLabel === 'Brand Activation' &&
    rec.profile?.category === 'Brand Identity & Doctrine', JSON.stringify(rec.profile?.serviceLabel));
  check('profile formats the amount', rec.profile.amountFormatted === '$125.00');
  check('profile suggests next actions', Array.isArray(rec.profile.nextActions) && rec.profile.nextActions.length > 0);
  check('paid client starts at Formal Onboarding', rec.internal.stage === 'Formal Onboarding');
}

console.log('\n— create (universal backend envelope) —');
let envelopeId = null;
{
  const envelope = {
    event: 'onboarding.paid',
    sentAt: new Date().toISOString(),
    division: 'sgc',
    source: 'website',
    submission: {
      id: 'sub_engine_001',
      createdAt: new Date().toISOString(),
      clientName: 'Northwind Coffee',
      clientEmail: 'ops@northwind.example',
      phone: '5559998888',
      serviceType: 'growth-monthly',
      notes: 'Wants monthly messaging support.',
      source: 'website',
      extra: { referral: 'instagram' },
      payment: { status: 'paid', amountTotal: 12500, currency: 'usd', sessionId: 'cs_test_northwind' },
    },
    payment: { provider: 'stripe', status: 'paid', amountTotal: 12500, currency: 'usd', sessionId: 'cs_test_northwind' },
    engine: { name: 'jade2-engine', version: '1.0.0' },
  };

  const r = await call('POST', '/api/internal/clients', { body: envelope });
  envelopeId = r.body?.id;
  check('engine envelope accepted → 201', r.status === 201, JSON.stringify(r.body?.error));
  const rec = r.body.record;
  check('envelope flattened correctly',
    rec.clientName === 'Northwind Coffee' && rec.serviceType === 'growth-monthly' &&
    rec.payment.amount === 12500 && rec.payment.stripeSessionId === 'cs_test_northwind',
    JSON.stringify(rec.payment));
  check('externalId links back to the submission', rec.externalId === 'sub_engine_001');
  check('source marked as external onboarding', rec.source.startsWith('SGC_EXTERNAL_ONBOARDING'));
  check('extra fields preserved', rec.extra.referral === 'instagram' && rec.extra.engineEvent === 'onboarding.paid');

  // The engine's /onboarding path is an accepted alias.
  const alias = await call('POST', '/api/internal/onboarding', {
    body: {
      ...envelope,
      // Top-level payment is authoritative, so override it too.
      payment: { ...envelope.payment, sessionId: 'cs_test_alias' },
      submission: {
        ...envelope.submission,
        id: 'sub_engine_alias',
        clientEmail: 'alias@example.com',
        payment: { ...envelope.submission.payment, sessionId: 'cs_test_alias' },
      },
    },
  });
  check('POST /api/internal/onboarding alias works', alias.status === 201, JSON.stringify(alias.body?.error));

  // Same envelope, same session id, different submission id → still one record.
  const dupeSession = await call('POST', '/api/internal/onboarding', {
    body: {
      ...envelope,
      submission: { ...envelope.submission, id: 'sub_engine_other', payment: { ...envelope.submission.payment } },
    },
  });
  check('same stripe session via alias → update, not duplicate',
    dupeSession.status === 200 && dupeSession.body.created === false,
    JSON.stringify({ status: dupeSession.status, created: dupeSession.body?.created }));
}

console.log('\n— idempotency —');
{
  const again = await call('POST', '/api/internal/clients', {
    body: {
      event: 'onboarding.paid',
      division: 'sgc',
      submission: {
        id: 'sub_engine_001',
        clientName: 'Northwind Coffee',
        clientEmail: 'ops@northwind.example',
        phone: '5559998888',
        serviceType: 'growth-monthly',
        payment: { status: 'paid', amountTotal: 12500, currency: 'usd', sessionId: 'cs_test_northwind' },
      },
    },
  });
  check('same submission id → update, not duplicate',
    again.status === 200 && again.body.created === false && again.body.id === envelopeId,
    JSON.stringify({ status: again.status, id: again.body?.id }));

  const bySession = await call('POST', '/api/internal/clients', {
    body: { ...flatClient, paymentStatus: 'refunded' },
  });
  check('same stripe session → update, not duplicate',
    bySession.status === 200 && bySession.body.id === auroraId &&
    bySession.body.record.payment.status === 'refunded');

  // Put it back for the remaining tests.
  await call('PUT', `/api/internal/clients/${auroraId}`, { body: { payment: { status: 'paid' } } });

  const list = await call('GET', '/api/internal/clients');
  check('no duplicates created — three distinct records', list.body.total === 3, `total=${list.body.total}`);
}

console.log('\n— validation —');
{
  const bad = await call('POST', '/api/internal/clients', { body: { clientName: 'x', clientEmail: 'nope' } });
  check('missing/invalid fields → 422', bad.status === 422 && bad.body.error.code === 'validation_failed');
  check('422 names each bad field',
    Object.keys(bad.body.error.details.fields).length >= 3, JSON.stringify(bad.body.error.details.fields));

  const empty = await call('POST', '/api/internal/clients', { body: {} });
  check('empty body → 422', empty.status === 422);

  const weirdStatus = await call('POST', '/api/internal/clients', {
    body: { ...flatClient, stripeSessionId: 'cs_weird', paymentStatus: 'banana' },
  });
  check('unknown payment status becomes "unknown"', weirdStatus.body.record.payment.status === 'unknown');

  const decimals = await call('POST', '/api/internal/clients', {
    body: { ...flatClient, clientEmail: 'decimals@example.com', stripeSessionId: 'cs_decimals', amountPaid: '12500' },
  });
  check('string amounts coerced to integer cents', decimals.body.record.payment.amount === 12500);
}

console.log('\n— auth —');
{
  const noKey = await call('GET', '/api/internal/clients', { key: null });
  check('no API key → 401', noKey.status === 401 && noKey.body.error.code === 'unauthorized');

  const wrongKey = await call('GET', '/api/internal/clients', { key: 'wrong-key-wrong-key-wrong-key' });
  check('wrong API key → 401', wrongKey.status === 401);

  const bearer = await call('GET', '/api/internal/clients', {
    key: null, headers: { Authorization: `Bearer ${KEY}` },
  });
  check('Authorization: Bearer accepted', bearer.status === 200);
}

console.log('\n— signature verification —');
{
  const body = { ...flatClient, clientEmail: 'signed@example.com', stripeSessionId: 'cs_signed' };
  const raw = JSON.stringify(body);
  const signature = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');

  const good = await fetch(`${BASE}/api/internal/clients`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': KEY,
      'x-jade2-signature': signature,
      'x-jade2-timestamp': String(Date.now()),
    },
    body: raw,
  });
  check('valid signature accepted', good.status === 201, `status ${good.status}`);

  const forged = await fetch(`${BASE}/api/internal/clients`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': KEY,
      'x-jade2-signature': 'deadbeef'.repeat(8),
      'x-jade2-timestamp': String(Date.now()),
    },
    body: JSON.stringify({ ...body, clientEmail: 'forged@example.com', stripeSessionId: 'cs_forged' }),
  });
  check('forged signature → 403', forged.status === 403, `status ${forged.status}`);

  const stale = await fetch(`${BASE}/api/internal/clients`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': KEY,
      'x-jade2-signature': signature,
      'x-jade2-timestamp': String(Date.now() - 3600000),
    },
    body: raw,
  });
  check('replayed old signature → 403', stale.status === 403, `status ${stale.status}`);

  const unsigned = await call('POST', '/api/internal/clients', {
    body: { ...flatClient, clientEmail: 'unsigned@example.com', stripeSessionId: 'cs_unsigned' },
  });
  check('unsigned request with a valid key still works', unsigned.status === 201);
}

console.log('\n— read + filter —');
{
  const all = await call('GET', '/api/internal/clients');
  check('GET list returns records + total', all.status === 200 && Array.isArray(all.body.records) && all.body.total > 0);

  const one = await call('GET', `/api/internal/clients/${auroraId}`);
  check('GET by id', one.status === 200 && one.body.record.id === auroraId);

  const missing = await call('GET', '/api/internal/clients/cli_nope');
  check('unknown id → 404', missing.status === 404);

  const byService = await call('GET', '/api/internal/clients?serviceType=growth-monthly');
  check('filter by serviceType',
    byService.body.records.length > 0 && byService.body.records.every((r) => r.serviceType === 'growth-monthly'));

  const byStatus = await call('GET', '/api/internal/clients?paymentStatus=paid');
  check('filter by paymentStatus', byStatus.body.records.every((r) => r.payment.status === 'paid'));

  const byDate = await call('GET', `/api/internal/clients?from=${new Date().toISOString().slice(0, 10)}`);
  check('filter by date (from)', byDate.body.records.length > 0);

  const future = await call('GET', '/api/internal/clients?from=2099-01-01');
  check('date filter excludes correctly', future.body.records.length === 0);

  const search = await call('GET', '/api/internal/clients?q=northwind');
  check('free-text search',
    search.body.records.length > 0 &&
    search.body.records.every((r) => JSON.stringify(r).toLowerCase().includes('northwind')),
    `matched ${search.body.records.length}`);

  const noMatch = await call('GET', '/api/internal/clients?q=zzzz-no-such-client');
  check('free-text search with no matches', noMatch.body.records.length === 0);

  const paged = await call('GET', '/api/internal/clients?limit=2&offset=0');
  check('pagination respected', paged.body.records.length === 2 && paged.body.limit === 2);

  const sorted = await call('GET', '/api/internal/clients?sort=name');
  const names = sorted.body.records.map((r) => r.clientName);
  check('sort by name', JSON.stringify(names) === JSON.stringify([...names].sort()));

  const stats = await call('GET', '/api/internal/stats');
  check('stats endpoint', stats.status === 200 && stats.body.stats.total > 0 && stats.body.stats.byStatus.paid > 0);
}

console.log('\n— update —');
{
  const updated = await call('PUT', `/api/internal/clients/${auroraId}`, {
    body: { internal: { stage: 'Identity Alignment', owner: 'J. LaFleur', internalNotes: 'Kickoff booked.' } },
  });
  check('PUT updates internal fields',
    updated.status === 200 && updated.body.record.internal.stage === 'Identity Alignment' &&
    updated.body.record.internal.owner === 'J. LaFleur');
  check('updatedAt advanced', updated.body.record.updatedAt >= updated.body.record.createdAt);
  check('untouched fields preserved', updated.body.record.clientEmail === 'hello@aurorastudios.example');
  check('profile regenerated on update', Boolean(updated.body.record.profile.generatedAt));

  const partial = await call('PUT', `/api/internal/clients/${auroraId}`, { body: { payment: { status: 'refunded' } } });
  check('partial payment update keeps the session id',
    partial.body.record.payment.stripeSessionId === 'cs_test_aurora' &&
    partial.body.record.payment.status === 'refunded');
  check('earlier internal notes kept', partial.body.record.internal.internalNotes === 'Kickoff booked.');

  const badUpdate = await call('PUT', `/api/internal/clients/${auroraId}`, { body: { clientEmail: 'not-an-email' } });
  check('invalid update → 422', badUpdate.status === 422);

  const missing = await call('PUT', '/api/internal/clients/cli_nope', { body: { notes: 'x' } });
  check('update unknown id → 404', missing.status === 404);
}

console.log('\n— delete —');
{
  const temp = await call('POST', '/api/internal/clients', {
    body: { ...flatClient, clientEmail: 'temp@example.com', stripeSessionId: 'cs_temp' },
  });
  const tempId = temp.body.id;

  const removed = await call('DELETE', `/api/internal/clients/${tempId}`);
  check('DELETE → 200', removed.status === 200 && removed.body.deleted === true);

  const gone = await call('GET', `/api/internal/clients/${tempId}`);
  check('record no longer readable', gone.status === 404);

  const twice = await call('DELETE', `/api/internal/clients/${tempId}`);
  check('deleting twice → 404', twice.status === 404);
}

console.log('\n— persistence —');
{
  const { readFile } = await import('node:fs/promises');
  const path = await import('node:path');
  const file = path.join(process.env.DATA_DIR, 'clients.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  check('records written to disk', saved.records.length > 0 && saved.system === 'jade2-internal',
    `records=${saved.records?.length}`);
  check('deleted record archived',
    JSON.parse(await readFile(path.join(process.env.DATA_DIR, 'deleted.json'), 'utf8')).records.length === 1);

  // Re-read from a fresh store instance — proves data survives a restart.
  const { JsonStore } = await import('../src/services/storage/json.store.js');
  const fresh = new JsonStore({ dataDir: process.env.DATA_DIR });
  await fresh.init();
  const reloaded = await fresh.get(auroraId);
  check('records reload after a restart', reloaded?.clientName === 'Aurora Studios');
  check('internal notes survived the restart', reloaded?.internal?.internalNotes === 'Kickoff booked.');
}

console.log('\n— misc —');
{
  const noRoute = await call('GET', '/api/nope');
  check('unknown route → 404 envelope', noRoute.status === 404 && noRoute.body.error.code === 'not_found');

  const badJson = await fetch(`${BASE}/api/internal/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY },
    body: '{not json',
  });
  check('malformed JSON → 400', badJson.status === 400, `status ${badJson.status}`);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
server.close();
process.exit(fail === 0 ? 0 : 1);
