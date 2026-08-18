/**
 * Internal client profile generator.
 *
 * Every stored record carries a derived `profile` object — the working view
 * staff and internal tools read, computed from the raw intake so nobody has to
 * re-derive it. It is regenerated on every write, so it can never drift from
 * the underlying fields.
 *
 * Add a division's own derivations by extending SERVICE_CATALOG below; the
 * generator falls back to sensible defaults for anything it doesn't recognise.
 */

import { initials, slugify } from '../utils/ids.js';
import { formatAmount } from '../utils/sanitize.js';

/**
 * What each serviceType means internally. Unknown services still work — they
 * get a title-cased label and the defaults.
 */
const SERVICE_CATALOG = {
  'brand-activation': {
    label: 'Brand Activation',
    category: 'Brand Identity & Doctrine',
    engagement: 'one-time',
    priority: 'high',
    deliverables: ['Full brand assessment', 'Logo', 'Tagline', 'One IG reel', '“Life of a Brand” article'],
  },
  'essential-monthly': {
    label: 'Essential Consulting',
    category: 'Ongoing Consulting',
    engagement: 'monthly',
    priority: 'standard',
    deliverables: ['Monthly guidance', 'Messaging feedback', 'Brand consistency support'],
  },
  'growth-monthly': {
    label: 'Growth Consulting',
    category: 'Ongoing Consulting',
    engagement: 'monthly',
    priority: 'high',
    deliverables: ['Messaging development', 'Content direction', 'Growth guidance'],
  },
  'strategic-counsel': {
    label: 'Strategic Counsel',
    category: 'Strategic Counsel',
    engagement: 'monthly',
    priority: 'high',
    deliverables: ['Expanded positioning', 'Strategic messaging', 'Advisory sessions'],
  },
  consultation: {
    label: 'Introductory Consultation',
    category: 'Discovery',
    engagement: 'one-time',
    priority: 'low',
    deliverables: ['Discovery call', 'Written recommendation'],
  },
};

const DIVISION_LABELS = {
  sgc: 'SGC',
  ars: 'ARS',
  'art-of-lumiere': 'Art of Lumière',
  'kth-lab-motion': 'KTH LAB Motion',
  'webology-pulse': 'Webology Pulse',
  mrsonic: 'MRSonic',
  'webrunner-studio': 'Webrunner Studio',
};

function titleCase(value) {
  return String(value || '')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * @param {object} record  A ClientRecord (before `profile` is attached).
 * @returns {object} the derived profile
 */
export function buildProfile(record) {
  const serviceKey = String(record.serviceType || '').toLowerCase();
  const service = SERVICE_CATALOG[serviceKey] || {
    label: titleCase(record.serviceType) || 'Unspecified Service',
    category: 'General',
    engagement: 'one-time',
    priority: 'standard',
    deliverables: [],
  };

  const paid = record.payment?.status === 'paid';
  const amount = record.payment?.amount;

  return {
    slug: slugify(record.clientName, record.id),
    initials: initials(record.clientName),
    displayName: record.clientName,

    divisionLabel: DIVISION_LABELS[record.division] || titleCase(record.division),
    serviceLabel: service.label,
    category: service.category,
    engagementType: service.engagement,
    priority: paid && service.priority === 'high' ? 'urgent' : service.priority,
    expectedDeliverables: service.deliverables,

    amountFormatted: typeof amount === 'number' ? formatAmount(amount, record.payment.currency) : '—',
    revenueType: service.engagement === 'monthly' ? 'recurring' : 'one-time',
    isActiveClient: paid,

    // What has to happen next, so an internal tool can render a task list
    // without knowing the business rules.
    nextActions: nextActionsFor(record, paid),

    contact: {
      email: record.clientEmail,
      phone: record.phone || null,
      preferred: record.phone ? 'phone-or-email' : 'email',
    },

    intakeSummary: buildSummary(record, service),
    generatedAt: new Date().toISOString(),
  };
}

function nextActionsFor(record, paid) {
  if (!paid) {
    return [
      'Confirm the payment status before starting work',
      'Send a follow-up if the checkout was abandoned',
    ];
  }
  return [
    'Review the intake notes and questionnaire',
    'Send the welcome email and onboarding packet',
    'Confirm the primary decision-maker',
    'Set the target completion date',
  ];
}

function buildSummary(record, service) {
  const parts = [
    `${record.clientName} purchased ${service.label}`,
    record.payment?.status === 'paid' ? 'and payment is confirmed' : `with payment ${record.payment?.status}`,
  ];
  if (record.notes) parts.push(`Client notes: ${record.notes.slice(0, 280)}`);
  return `${parts.join(' ')}.`;
}
