/**
 * Client record controller — the whole CRUD surface.
 *
 * POST   /api/internal/clients      create (accepts flat or engine envelope)
 * GET    /api/internal/clients      list + filter
 * GET    /api/internal/clients/:id  read one
 * PUT    /api/internal/clients/:id  update
 * DELETE /api/internal/clients/:id  delete (archived to data/deleted.json)
 */

import { asyncHandler } from '../utils/asyncHandler.js';
import { notFoundError, unprocessable } from '../utils/errors.js';
import { store } from '../services/storage/index.js';
import {
  normalizeInput,
  validateCreate,
  validateUpdate,
  buildClientRecord,
  applyUpdate,
  toClientModule,
  STAGES,
} from '../models/clientRecord.model.js';

/* ------------------------------------------------------------------ create */

export const createClient = asyncHandler(async (req, res) => {
  const normalised = normalizeInput(req.body);
  const validation = validateCreate(normalised);

  if (!validation.success) {
    throw unprocessable('The onboarding payload is missing or malformed fields.', { fields: validation.fields });
  }

  // Idempotency. The universal backend retries a failed delivery, and a
  // subscription renewal reuses the same submission id — neither should create
  // a duplicate client. Same submission id, or same Stripe session: update.
  const existing =
    (await store.findByExternalId(validation.data.externalId)) ||
    (await store.findBySessionId(validation.data.stripeSessionId));

  if (existing) {
    const refreshed = applyUpdate(existing, {
      clientName: validation.data.clientName,
      clientEmail: validation.data.clientEmail,
      phone: validation.data.phone,
      notes: validation.data.notes || existing.notes,
      payment: {
        status: validation.data.paymentStatus,
        amount: validation.data.amountPaid,
        currency: validation.data.currency,
        stripeSessionId: validation.data.stripeSessionId || existing.payment.stripeSessionId,
      },
      extra: validation.data.extra,
    });

    await store.update(existing.id, refreshed);

    req.log.info('client.updated_via_create', {
      id: existing.id,
      externalId: existing.externalId,
      paymentStatus: refreshed.payment.status,
    });

    return res.status(200).json({
      ok: true,
      created: false,
      updated: true,
      id: existing.id,
      record: refreshed,
    });
  }

  const record = buildClientRecord(validation.data);
  await store.create(record);

  req.log.info('client.created', {
    id: record.id,
    division: record.division,
    serviceType: record.serviceType,
    paymentStatus: record.payment.status,
    source: record.source,
  });

  return res.status(201).json({
    ok: true,
    created: true,
    id: record.id,
    record,
  });
});

/* -------------------------------------------------------------------- read */

export const listClients = asyncHandler(async (req, res) => {
  const {
    serviceType, paymentStatus, division, source, stage,
    from, to, q, sort, limit, offset, includeArchived,
  } = req.query;

  const result = await store.list({
    serviceType,
    paymentStatus,
    division,
    source,
    stage,
    from,
    to,
    q,
    sort,
    limit,
    offset,
    includeArchived: includeArchived === '1' || includeArchived === 'true',
  });

  return res.json({
    ok: true,
    total: result.total,
    count: result.records.length,
    limit: result.limit,
    offset: result.offset,
    filters: { serviceType, paymentStatus, division, source, stage, from, to, q },
    records: result.records,
  });
});

export const getClient = asyncHandler(async (req, res) => {
  const record = await store.get(req.params.id);
  if (!record) throw notFoundError(`No client record with id "${req.params.id}".`);
  return res.json({ ok: true, record });
});

/* ------------------------------------------------------------------ update */

export const updateClient = asyncHandler(async (req, res) => {
  const existing = await store.get(req.params.id);
  if (!existing) throw notFoundError(`No client record with id "${req.params.id}".`);

  const validation = validateUpdate(req.body);
  if (!validation.success) {
    throw unprocessable('Some fields could not be updated.', { fields: validation.fields });
  }

  const updated = applyUpdate(existing, validation.data);
  await store.update(existing.id, updated);

  req.log.info('client.updated', { id: existing.id, stage: updated.internal.stage });

  return res.json({ ok: true, id: updated.id, record: updated });
});

/* ------------------------------------------------------------------ delete */

export const deleteClient = asyncHandler(async (req, res) => {
  const removed = await store.remove(req.params.id);
  if (!removed) throw notFoundError(`No client record with id "${req.params.id}".`);

  req.log.warn('client.deleted', { id: removed.id, clientName: removed.clientName });

  return res.json({
    ok: true,
    id: removed.id,
    deleted: true,
    archived: true,
    message: 'Record deleted. A copy is kept in data/deleted.json.',
  });
});

/* -------------------------------------------------- views for internal UIs */

/**
 * GET /api/internal/clients-modules
 * The shape the SGC Client System needs to build one module per client.
 */
export const listClientModules = asyncHandler(async (req, res) => {
  const result = await store.list({ limit: 500, sort: 'newest' });
  return res.json({
    ok: true,
    count: result.records.length,
    clients: result.records.map((record) => ({
      ...toClientModule(record),
      record,
    })),
  });
});

/** GET /api/internal/stats — counts for an internal dashboard. */
export const clientStats = asyncHandler(async (req, res) => {
  const stats = await store.stats();
  return res.json({ ok: true, stats, stages: STAGES });
});
