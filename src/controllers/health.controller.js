/** Health probe for monitoring and for the SGC Client System's connection test. */

import { asyncHandler } from '../utils/asyncHandler.js';
import { config, auditConfig } from '../config/index.js';
import { store } from '../services/storage/index.js';

const startedAt = Date.now();

export const health = asyncHandler(async (req, res) => {
  const { warnings } = auditConfig();
  const stats = await store.stats();

  res.json({
    ok: true,
    status: 'healthy',
    service: 'jade2-internal',
    version: '1.0.0',
    environment: config.env,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
    storage: { driver: stats.driver, records: stats.total },
    auth: {
      apiKeyRequired: Boolean(config.auth.apiKey),
      signatureVerification: Boolean(config.auth.signingSecret),
      unauthenticatedReads: config.auth.allowUnauthenticatedReads,
    },
    ...(warnings.length ? { warnings } : {}),
  });
});
