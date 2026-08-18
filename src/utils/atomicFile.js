/**
 * Atomic JSON file helpers.
 *
 * A half-written client file is worse than no file, so every write goes to a
 * temporary file first and is renamed into place — rename is atomic on the same
 * filesystem, so a crash mid-write leaves the previous good version intact.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

/** @returns {Promise<any>} parsed JSON, or `fallback` if the file is absent. */
export async function readJson(filePath, fallback = null) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return raw.trim() ? JSON.parse(raw) : fallback;
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    if (error instanceof SyntaxError) {
      // Keep the corrupt file for inspection rather than overwriting it.
      const quarantine = `${filePath}.corrupt-${Date.now()}`;
      await fs.rename(filePath, quarantine).catch(() => {});
      const wrapped = new Error(`${filePath} contained invalid JSON. Moved to ${quarantine}.`);
      wrapped.cause = error;
      throw wrapped;
    }
    throw error;
  }
}

export async function writeJsonAtomic(filePath, value) {
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await fs.rename(tmp, filePath);
}
