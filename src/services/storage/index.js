/**
 * Storage layer entry point.
 *
 * Controllers import `store` from here and never touch a driver directly.
 * Adding SQLite or Postgres means writing a class with the same methods —
 * init, create, get, findByExternalId, findBySessionId, list, update, remove,
 * stats — registering it below, and setting STORAGE_DRIVER.
 */

import { config } from '../../config/index.js';
import { logger } from '../../config/logger.js';
import { JsonStore } from './json.store.js';

const drivers = {
  json: () => new JsonStore(),
};

const factory = drivers[config.storage.driver] || drivers.json;

export const store = factory();

export async function initStore() {
  await store.init();
  logger.info('storage.initialised', { driver: config.storage.driver });
  return store;
}
