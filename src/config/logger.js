/**
 * Structured JSON logger with redaction. Same shape as the universal backend's
 * logger so both services' logs read alike.
 */

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const threshold = LEVELS[(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? LEVELS.info;

const REDACT = new Set(['apikey', 'api_key', 'authorization', 'signature', 'secret', 'password', 'token']);

function redact(value, depth = 0) {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACT.has(k.toLowerCase()) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

function write(level, msg, meta) {
  if (LEVELS[level] > threshold) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: 'jade2-internal',
    msg,
    ...redact(meta || {}),
  });
  if (level === 'error') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
}

export const logger = {
  error: (m, meta) => write('error', m, meta),
  warn: (m, meta) => write('warn', m, meta),
  info: (m, meta) => write('info', m, meta),
  debug: (m, meta) => write('debug', m, meta),
  child(bindings) {
    return {
      error: (m, meta) => write('error', m, { ...bindings, ...meta }),
      warn: (m, meta) => write('warn', m, { ...bindings, ...meta }),
      info: (m, meta) => write('info', m, { ...bindings, ...meta }),
      debug: (m, meta) => write('debug', m, { ...bindings, ...meta }),
      child: (more) => logger.child({ ...bindings, ...more }),
    };
  },
};
