/** Express assembly. Kept separate from server.js so tests can import it. */

import express from 'express';
import cors from 'cors';
import { config } from './config/index.js';
import { logger } from './config/logger.js';
import { requestId, accessLog } from './middleware/requestId.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import { apiRouter } from './routes/index.js';

function corsOptions(origin, callback) {
  // No Origin header: server-to-server (the universal backend) or curl.
  if (!origin) return callback(null, true);
  if (config.allowedOrigins.includes('*')) return callback(null, true);
  if (config.allowedOrigins.includes(origin)) return callback(null, true);

  logger.warn('cors.blocked', { origin });
  return callback(null, false);
}

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(requestId);
  app.use(accessLog);
  app.use(
    cors({
      origin: corsOptions,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'x-request-id'],
      exposedHeaders: ['x-request-id'],
      maxAge: 86400,
    })
  );

  app.use(
    express.json({
      limit: '1mb',
      // Raw bytes are needed to verify the universal backend's HMAC.
      verify: (req, _res, buffer) => {
        req.rawBody = buffer;
      },
    })
  );

  app.get('/', (req, res) => {
    res.json({
      ok: true,
      service: 'jade2-internal',
      description: 'Jade 2 Capital internal onboarding system. Internal use only.',
      version: '1.0.0',
      endpoints: [
        'GET    /api/health',
        'POST   /api/internal/clients          (x-api-key)',
        'POST   /api/internal/onboarding       (x-api-key, alias for the engine)',
        'GET    /api/internal/clients          (x-api-key)',
        'GET    /api/internal/clients/:id      (x-api-key)',
        'PUT    /api/internal/clients/:id      (x-api-key)',
        'DELETE /api/internal/clients/:id      (x-api-key)',
        'GET    /api/internal/clients-modules  (x-api-key)',
        'GET    /api/internal/stats            (x-api-key)',
      ],
    });
  });

  app.use('/api', apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
