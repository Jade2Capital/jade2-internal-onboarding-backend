/**
 * JSON file store.
 *
 * All records live in one file (`data/clients.json`), held in memory and
 * written atomically. Zero setup, readable by hand, trivially backed up — the
 * right default for an internal system measured in hundreds of records rather
 * than millions.
 *
 * Writes are serialised through a promise chain so two concurrent requests
 * cannot interleave and lose one another's changes.
 *
 * Outgrowing it looks like: slow reads past ~50k records, or more than one
 * instance of this service. Both are solved by implementing the same nine
 * methods against SQLite or Postgres and exporting that from storage/index.js.
 */

import path from 'node:path';
import { config } from '../../config/index.js';
import { logger } from '../../config/logger.js';
import { ensureDir, readJson, writeJsonAtomic } from '../../utils/atomicFile.js';

const log = logger.child({ component: 'store.json' });

export class JsonStore {
  constructor({ dataDir = config.storage.dataDir } = {}) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'clients.json');
    this.deletedFile = path.join(dataDir, 'deleted.json');
    this.records = new Map();
    this.ready = false;
    this.writeChain = Promise.resolve();
  }

  async init() {
    if (this.ready) return this;
    await ensureDir(this.dataDir);

    const loaded = await readJson(this.file, { records: [] });
    const records = Array.isArray(loaded) ? loaded : loaded.records || [];
    for (const record of records) this.records.set(record.id, record);

    this.ready = true;
    log.info('store.ready', { file: this.file, records: this.records.size });
    return this;
  }

  /** Serialise writes: each flush waits for the previous one. */
  flush() {
    this.writeChain = this.writeChain
      .then(() =>
        writeJsonAtomic(this.file, {
          system: 'jade2-internal',
          version: 1,
          updatedAt: new Date().toISOString(),
          count: this.records.size,
          records: [...this.records.values()],
        })
      )
      .catch((error) => {
        log.error('store.write.failed', { error: error.message });
        throw error;
      });
    return this.writeChain;
  }

  async create(record) {
    this.records.set(record.id, record);
    await this.flush();
    return record;
  }

  async get(id) {
    return this.records.get(id) || null;
  }

  /** Match on the universal backend's submission id — makes POSTs idempotent. */
  async findByExternalId(externalId) {
    if (!externalId) return null;
    for (const record of this.records.values()) {
      if (record.externalId === externalId) return record;
    }
    return null;
  }

  async findBySessionId(sessionId) {
    if (!sessionId) return null;
    for (const record of this.records.values()) {
      if (record.payment?.stripeSessionId === sessionId) return record;
    }
    return null;
  }

  /**
   * @param {object} [filters]
   * @param {string} [filters.serviceType]
   * @param {string} [filters.paymentStatus]
   * @param {string} [filters.division]
   * @param {string} [filters.source]
   * @param {string} [filters.stage]
   * @param {string} [filters.from]   ISO date — createdAt >= from
   * @param {string} [filters.to]     ISO date — createdAt <= to
   * @param {string} [filters.q]      Free text over name, email, phone, notes
   * @param {boolean} [filters.includeArchived]
   * @param {string} [filters.sort]   'newest' | 'oldest' | 'name'
   * @param {number} [filters.limit]
   * @param {number} [filters.offset]
   */
  async list(filters = {}) {
    const {
      serviceType, paymentStatus, division, source, stage,
      from, to, q, includeArchived = false,
      sort = 'newest', limit = 100, offset = 0,
    } = filters;

    const needle = q ? String(q).toLowerCase() : null;
    const fromTime = from ? Date.parse(from) : null;
    const toTime = to ? Date.parse(to) : null;

    let results = [...this.records.values()].filter((record) => {
      if (!includeArchived && record.internal?.archived) return false;
      if (serviceType && record.serviceType?.toLowerCase() !== String(serviceType).toLowerCase()) return false;
      if (paymentStatus && record.payment?.status !== String(paymentStatus).toLowerCase()) return false;
      if (division && record.division !== String(division).toLowerCase()) return false;
      if (source && !String(record.source || '').toLowerCase().includes(String(source).toLowerCase())) return false;
      if (stage && record.internal?.stage !== stage) return false;

      const created = Date.parse(record.createdAt);
      if (fromTime && created < fromTime) return false;
      // An inclusive `to` date means "through the end of that day".
      if (toTime && created > (String(to).length <= 10 ? toTime + 86399999 : toTime)) return false;

      if (needle) {
        const haystack = [
          record.clientName, record.clientEmail, record.phone,
          record.notes, record.serviceType, record.internal?.owner,
          record.internal?.internalNotes, record.payment?.stripeSessionId,
        ].join(' ').toLowerCase();
        if (!haystack.includes(needle)) return false;
      }

      return true;
    });

    if (sort === 'oldest') results.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    else if (sort === 'name') results.sort((a, b) => a.clientName.localeCompare(b.clientName));
    else results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const total = results.length;
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    return { total, limit: safeLimit, offset: safeOffset, records: results.slice(safeOffset, safeOffset + safeLimit) };
  }

  async update(id, record) {
    if (!this.records.has(id)) return null;
    this.records.set(id, record);
    await this.flush();
    return record;
  }

  async remove(id) {
    const record = this.records.get(id);
    if (!record) return null;

    this.records.delete(id);

    if (config.storage.archiveDeletes) {
      // Deleting a paying client's record by mistake should be recoverable.
      const archive = await readJson(this.deletedFile, { records: [] });
      archive.records = [...(archive.records || []), { ...record, deletedAt: new Date().toISOString() }];
      await writeJsonAtomic(this.deletedFile, archive);
    }

    await this.flush();
    return record;
  }

  async stats() {
    const records = [...this.records.values()];
    const byStatus = {};
    const byService = {};
    const byDivision = {};
    let revenue = 0;

    for (const record of records) {
      const status = record.payment?.status || 'unknown';
      byStatus[status] = (byStatus[status] || 0) + 1;
      byService[record.serviceType] = (byService[record.serviceType] || 0) + 1;
      byDivision[record.division] = (byDivision[record.division] || 0) + 1;
      if (status === 'paid' && typeof record.payment?.amount === 'number') revenue += record.payment.amount;
    }

    return {
      driver: 'json',
      file: this.file,
      total: records.length,
      archived: records.filter((r) => r.internal?.archived).length,
      byStatus,
      byService,
      byDivision,
      paidRevenueMinorUnits: revenue,
    };
  }
}
