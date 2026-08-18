/**
 * ClientRecord — the canonical internal record.
 *
 * Two input shapes are accepted so the universal backend can post either
 * directly to this endpoint or through its generic connector:
 *
 *   FLAT      { clientName, clientEmail, phone, serviceType, notes,
 *               paymentStatus, amountPaid, currency, stripeSessionId, source }
 *
 *   ENVELOPE  { event, division, submission: { …, payment: {…} }, payment: {…} }
 *             ← exactly what jade2-engine's internal connector sends
 *
 * `normalizeInput` flattens either one, so nothing downstream has to care which
 * arrived. That is what lets INTERNAL_API_URL point straight at
 * POST /api/internal/clients with no adapter in between.
 */

import { z } from 'zod';
import { clientId, slugify, initials } from '../utils/ids.js';
import { cleanEmail, cleanPhone, cleanText, toMinorUnits } from '../utils/sanitize.js';
import { buildProfile } from '../services/profile.service.js';

export const PAYMENT_STATUS = Object.freeze(['pending', 'paid', 'failed', 'refunded', 'cancelled', 'unknown']);

export const STAGES = Object.freeze([
  'Intake Received',
  'Formal Onboarding',
  'Identity Alignment',
  'Production',
  'Client Review',
  'Final Delivery',
  'Retention',
]);

/* ------------------------------------------------------------------ input -- */

const flatSchema = z.object({
  clientName: z.string().trim().min(2, 'clientName must be at least 2 characters').max(160),
  clientEmail: z.string().trim().email('clientEmail must be a valid email address').max(254),
  phone: z.string().trim().max(32).optional().default(''),
  serviceType: z.string().trim().min(1, 'serviceType is required').max(120),
  notes: z.string().trim().max(8000).optional().default(''),

  paymentStatus: z.string().trim().max(32).optional().default('pending'),
  amountPaid: z.union([z.number(), z.string()]).optional(),
  currency: z.string().trim().max(8).optional().default('usd'),
  stripeSessionId: z.string().trim().max(200).optional().default(''),

  source: z.string().trim().max(120).optional().default('SGC_EXTERNAL_ONBOARDING'),
  division: z.string().trim().max(60).optional().default('sgc'),

  // Anything a division needs beyond the core fields.
  extra: z.record(z.unknown()).optional().default({}),

  // Optional internal fields on create.
  stage: z.string().trim().max(60).optional(),
  owner: z.string().trim().max(120).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  internalNotes: z.string().trim().max(8000).optional(),

  // Idempotency: reuse the universal backend's submission id when present.
  externalId: z.string().trim().max(120).optional(),
});

/**
 * Flatten an incoming body of either shape.
 * @returns {object} something flatSchema can parse
 */
export function normalizeInput(body) {
  if (!body || typeof body !== 'object') return {};

  // Envelope from jade2-engine.
  if (body.submission && typeof body.submission === 'object') {
    const s = body.submission;
    const payment = body.payment || s.payment || {};

    return {
      clientName: s.clientName,
      clientEmail: s.clientEmail,
      phone: s.phone,
      serviceType: s.serviceType,
      notes: s.notes,

      paymentStatus: payment.status || 'pending',
      amountPaid: payment.amountTotal ?? payment.amount ?? null,
      currency: payment.currency || 'usd',
      stripeSessionId: payment.sessionId || '',

      source: s.source ? `SGC_EXTERNAL_ONBOARDING:${s.source}` : 'SGC_EXTERNAL_ONBOARDING',
      division: body.division || s.division || 'sgc',
      extra: { ...(s.extra || {}), engineEvent: body.event || null, engine: body.engine || null },
      externalId: s.id || undefined,
    };
  }

  // Flat body — pass through, tolerating a nested payment object.
  const payment = body.payment || {};
  return {
    ...body,
    paymentStatus: body.paymentStatus ?? payment.status,
    amountPaid: body.amountPaid ?? payment.amount ?? payment.amountTotal,
    currency: body.currency ?? payment.currency,
    stripeSessionId: body.stripeSessionId ?? payment.stripeSessionId ?? payment.sessionId,
  };
}

/** Validate a normalised body. @returns {{success:boolean, data?:object, fields?:object}} */
export function validateCreate(input) {
  const result = flatSchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };

  const fields = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  return { success: false, fields };
}

/* ----------------------------------------------------------------- record -- */

/**
 * Build a stored ClientRecord from validated input.
 * @returns {object} ClientRecord
 */
export function buildClientRecord(input) {
  const now = new Date().toISOString();
  const name = cleanText(input.clientName, 160);
  const status = normalizeStatus(input.paymentStatus);

  const record = {
    id: clientId(),
    clientName: name,
    clientEmail: cleanEmail(input.clientEmail),
    phone: cleanPhone(input.phone || ''),
    serviceType: cleanText(input.serviceType, 120),
    notes: cleanText(input.notes || '', 8000),

    payment: {
      status,
      amount: toMinorUnits(input.amountPaid),
      currency: cleanText(input.currency || 'usd', 8).toLowerCase(),
      stripeSessionId: cleanText(input.stripeSessionId || '', 200),
    },

    source: cleanText(input.source || 'SGC_EXTERNAL_ONBOARDING', 120),
    division: cleanText(input.division || 'sgc', 60).toLowerCase(),
    externalId: input.externalId ? cleanText(input.externalId, 120) : null,
    extra: input.extra && typeof input.extra === 'object' ? input.extra : {},

    // Internal working state — owned by staff, never by the incoming payload.
    internal: {
      stage: input.stage && STAGES.includes(input.stage) ? input.stage : defaultStage(status),
      owner: cleanText(input.owner || '', 120),
      tags: Array.isArray(input.tags) ? input.tags.map((t) => cleanText(t, 40)).filter(Boolean) : [],
      internalNotes: cleanText(input.internalNotes || '', 8000),
      archived: false,
    },

    createdAt: now,
    updatedAt: now,
  };

  record.profile = buildProfile(record);
  return record;
}

/** Fields an internal tool is allowed to change via PUT. */
const updatableSchema = z.object({
  clientName: z.string().trim().min(2).max(160).optional(),
  clientEmail: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(32).optional(),
  serviceType: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(8000).optional(),

  payment: z
    .object({
      status: z.string().trim().max(32).optional(),
      amount: z.union([z.number(), z.string()]).optional(),
      currency: z.string().trim().max(8).optional(),
      stripeSessionId: z.string().trim().max(200).optional(),
    })
    .optional(),

  internal: z
    .object({
      stage: z.string().trim().max(60).optional(),
      owner: z.string().trim().max(120).optional(),
      tags: z.array(z.string().max(40)).max(20).optional(),
      internalNotes: z.string().trim().max(8000).optional(),
      archived: z.boolean().optional(),
    })
    .optional(),

  extra: z.record(z.unknown()).optional(),
});

export function validateUpdate(input) {
  const result = updatableSchema.safeParse(input || {});
  if (result.success) return { success: true, data: result.data };

  const fields = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  return { success: false, fields };
}

/** Apply a validated patch to an existing record, refreshing the profile. */
export function applyUpdate(existing, patch) {
  const updated = {
    ...existing,
    ...('clientName' in patch ? { clientName: cleanText(patch.clientName, 160) } : {}),
    ...('clientEmail' in patch ? { clientEmail: cleanEmail(patch.clientEmail) } : {}),
    ...('phone' in patch ? { phone: cleanPhone(patch.phone) } : {}),
    ...('serviceType' in patch ? { serviceType: cleanText(patch.serviceType, 120) } : {}),
    ...('notes' in patch ? { notes: cleanText(patch.notes, 8000) } : {}),

    payment: {
      ...existing.payment,
      ...(patch.payment
        ? {
            ...('status' in patch.payment ? { status: normalizeStatus(patch.payment.status) } : {}),
            ...('amount' in patch.payment ? { amount: toMinorUnits(patch.payment.amount) } : {}),
            ...('currency' in patch.payment ? { currency: cleanText(patch.payment.currency, 8).toLowerCase() } : {}),
            ...('stripeSessionId' in patch.payment
              ? { stripeSessionId: cleanText(patch.payment.stripeSessionId, 200) }
              : {}),
          }
        : {}),
    },

    internal: {
      ...existing.internal,
      ...(patch.internal
        ? {
            ...('stage' in patch.internal ? { stage: cleanText(patch.internal.stage, 60) } : {}),
            ...('owner' in patch.internal ? { owner: cleanText(patch.internal.owner, 120) } : {}),
            ...('tags' in patch.internal
              ? { tags: patch.internal.tags.map((t) => cleanText(t, 40)).filter(Boolean) }
              : {}),
            ...('internalNotes' in patch.internal
              ? { internalNotes: cleanText(patch.internal.internalNotes, 8000) }
              : {}),
            ...('archived' in patch.internal ? { archived: Boolean(patch.internal.archived) } : {}),
          }
        : {}),
    },

    ...(patch.extra ? { extra: { ...existing.extra, ...patch.extra } } : {}),
    updatedAt: new Date().toISOString(),
  };

  updated.profile = buildProfile(updated);
  return updated;
}

/* ---------------------------------------------------------------- helpers -- */

export function normalizeStatus(value) {
  const status = cleanText(value || '', 32).toLowerCase();
  return PAYMENT_STATUS.includes(status) ? status : status ? 'unknown' : 'pending';
}

function defaultStage(status) {
  return status === 'paid' ? 'Formal Onboarding' : 'Intake Received';
}

/** Shape used by the SGC Client System's module hydration. */
export function toClientModule(record) {
  return {
    id: record.profile?.slug || slugify(record.clientName, record.id),
    recordId: record.id,
    name: record.clientName,
    category: record.profile?.category || record.serviceType,
    initials: initials(record.clientName),
  };
}
