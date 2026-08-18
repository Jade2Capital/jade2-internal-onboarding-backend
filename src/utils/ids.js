/** Identifier and slug helpers. */

import { randomBytes } from 'node:crypto';

/** e.g. cli_lz8k3f2a_7b91c4 — an internal client record id. */
export function clientId() {
  return `cli_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}

export function requestIdValue() {
  return randomBytes(8).toString('hex');
}

/** URL/DOM-safe slug used by the SGC Client System as an element id. */
export function slugify(value, fallback = 'client') {
  const slug = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || fallback;
}

/** "Jadrian LaFleur" → "JL" */
export function initials(value) {
  return String(value || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}
