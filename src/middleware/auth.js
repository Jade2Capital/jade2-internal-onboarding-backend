/**
 * Authentication.
 *
 * Two independent layers:
 *
 *   1. API key   — every request needs x-api-key (or Authorization: Bearer).
 *                  Reads can be opened up with ALLOW_UNAUTHENTICATED_READS.
 *   2. Signature — if SIGNING_SECRET is set, POSTs carrying an
 *                  x-jade2-signature header must prove they came from the
 *                  universal backend, and must not be replays of old requests.
 *
 * Requests without a signature header still pass layer 2 — that is what lets an
 * internal tool or curl write records with just the key.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config/index.js';
import { unauthorized, forbidden } from '../utils/errors.js';

function safeEqual(a, b) {
  const bufferA = Buffer.from(String(a), 'utf8');
  const bufferB = Buffer.from(String(b), 'utf8');
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

export function requireApiKey(req, res, next) {
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  if (isRead && config.auth.allowUnauthenticatedReads) return next();

  if (!config.auth.apiKey) {
    return next(unauthorized('INTERNAL_API_KEY is not configured on this server.'));
  }

  const provided = req.get('x-api-key') || (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!provided || !safeEqual(provided, config.auth.apiKey)) {
    req.log?.warn('auth.rejected', { path: req.originalUrl, method: req.method });
    return next(unauthorized());
  }

  return next();
}

export function verifySignature(req, res, next) {
  const secret = config.auth.signingSecret;
  if (!secret) return next();

  const signature = req.get('x-jade2-signature');
  if (!signature) return next(); // Unsigned callers rely on the API key alone.

  const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
  const expected = createHmac('sha256', secret).update(raw).digest('hex');

  if (!safeEqual(expected, signature)) {
    req.log?.warn('signature.invalid', { path: req.originalUrl });
    return next(forbidden('Payload signature did not match.'));
  }

  const maxAge = config.auth.signatureMaxAgeSeconds;
  if (maxAge > 0) {
    const timestamp = Number(req.get('x-jade2-timestamp'));
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > maxAge * 1000) {
      req.log?.warn('signature.stale', { path: req.originalUrl, timestamp });
      return next(forbidden('Signed request is too old — check the clock on the sending server.'));
    }
  }

  req.signatureVerified = true;
  return next();
}
