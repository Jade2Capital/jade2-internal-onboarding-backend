/** 404 + terminal error handling. One response envelope for the whole API. */

import { AppError } from '../utils/errors.js';
import { config } from '../config/index.js';

export function notFound(req, res) {
  res.status(404).json({
    ok: false,
    error: { code: 'not_found', message: `No route for ${req.method} ${req.originalUrl.split('?')[0]}` },
    requestId: req.id,
  });
}

// eslint-disable-next-line no-unused-vars -- Express detects error middleware by arity.
export function errorHandler(error, req, res, next) {
  const isApp = error instanceof AppError;
  const status = isApp ? error.status : error.status && error.status < 600 ? error.status : 500;

  const code = isApp
    ? error.code
    : error.type === 'entity.parse.failed'
      ? 'invalid_json'
      : error.type === 'entity.too.large'
        ? 'payload_too_large'
        : status >= 500
          ? 'internal_error'
          : 'bad_request';

  const message =
    isApp || status < 500 ? error.message || 'Request could not be completed.' : 'Internal error. Check the logs.';

  const log = req.log || console;
  const meta = { status, code, path: req.originalUrl?.split('?')[0], error: error.message };
  if (status >= 500) log.error('request.failed', { ...meta, stack: error.stack });
  else log.warn('request.rejected', meta);

  res.status(status).json({
    ok: false,
    error: {
      code,
      message,
      ...(isApp && error.details ? { details: error.details } : {}),
      ...(!config.isProduction && status >= 500 ? { debug: error.message } : {}),
    },
    requestId: req.id,
  });
}
