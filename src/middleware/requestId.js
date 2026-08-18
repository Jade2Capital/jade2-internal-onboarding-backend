/** Correlation id + access log. */

import { requestIdValue } from '../utils/ids.js';
import { logger } from '../config/logger.js';

export function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && incoming.length <= 100 ? incoming : requestIdValue();
  res.setHeader('x-request-id', req.id);
  req.log = logger.child({ requestId: req.id });
  next();
}

export function accessLog(req, res, next) {
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
    const line = { method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, durationMs };
    if (res.statusCode >= 500) req.log.error('request', line);
    else if (res.statusCode >= 400) req.log.warn('request', line);
    else req.log.info('request', line);
  });
  next();
}
