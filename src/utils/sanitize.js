/** Input hygiene, applied before anything is written to storage. */

export function cleanText(value, maxLength = 4000) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[^\n\t\x20-\uFFFF]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function cleanEmail(value) {
  return cleanText(value, 254).toLowerCase();
}

export function cleanPhone(value) {
  return cleanText(value, 32).replace(/[^\d+()\-.\s]/g, '');
}

/** Integer minor units, or null. Accepts "125.00", 12500, "12500". */
export function toMinorUnits(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(String(value).replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(number)) return null;
  return Math.round(number);
}

export function formatAmount(amount, currency = 'usd') {
  if (typeof amount !== 'number') return '—';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${String(currency).toUpperCase()}`;
  }
}
