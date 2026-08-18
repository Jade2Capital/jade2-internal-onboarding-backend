#!/usr/bin/env node
/**
 * Timestamped backup of the client store.
 *
 *   npm run backup
 *
 * Copies data/clients.json to data/backups/clients-<timestamp>.json. Run it
 * from cron (`0 2 * * * cd /path/to/jade2-internal && npm run backup`) so a bad
 * edit or a disk problem is never the end of the client history.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const dataDir = path.resolve(process.cwd(), process.env.DATA_DIR || './data');
const source = path.join(dataDir, 'clients.json');
const backupDir = path.join(dataDir, 'backups');

try {
  const contents = await fs.readFile(source, 'utf8');
  const parsed = JSON.parse(contents);

  await fs.mkdir(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(backupDir, `clients-${stamp}.json`);
  await fs.writeFile(target, contents, 'utf8');

  console.log(`Backed up ${parsed.count ?? parsed.records?.length ?? 0} records to ${target}`);
} catch (error) {
  if (error.code === 'ENOENT') {
    console.log(`Nothing to back up — ${source} does not exist yet.`);
    process.exit(0);
  }
  console.error(`Backup failed: ${error.message}`);
  process.exit(1);
}
