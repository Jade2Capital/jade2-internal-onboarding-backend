/**
 * Server entry point.
 *
 *   npm start
 *
 * Loads storage before accepting traffic, so the first request never races the
 * file read.
 */

import { createApp } from './app.js';
import { config, auditConfig } from './config/index.js';
import { logger } from './config/logger.js';
import { initStore } from './services/storage/index.js';

const { warnings, fatal } = auditConfig();
for (const warning of warnings) logger.warn('config.warning', { warning });

if (fatal.length) {
  for (const problem of fatal) logger.error('config.fatal', { problem });
  logger.error('boot.aborted', { reason: 'Fix the configuration problems above and restart.' });
  process.exit(1);
}

await initStore();

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info('server.listening', {
    port: config.port,
    environment: config.env,
    dataDir: config.storage.dataDir,
    node: process.version,
  });
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;

function shutdown(signal) {
  logger.info('server.shutdown', { signal });
  server.close(() => {
    logger.info('server.closed');
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => logger.error('unhandledRejection', { reason: String(reason) }));
process.on('uncaughtException', (error) => {
  logger.error('uncaughtException', { error: error.message, stack: error.stack });
  shutdown('uncaughtException');
});

export { app, server };
