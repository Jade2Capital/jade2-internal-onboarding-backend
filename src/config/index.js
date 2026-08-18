/**
 * Environment configuration — parsed once at boot, frozen, and the only place
 * in the codebase that reads process.env.
 */

import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const bool = (fallback) =>
  z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
    );

const int = (fallback) =>
  z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? fallback : Number(value)))
    .pipe(z.number().int());

const list = () =>
  z
    .string()
    .optional()
    .transform((value) =>
      (value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(8090),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),

  INTERNAL_API_KEY: z.string().optional().default(''),
  SIGNING_SECRET: z.string().optional().default(''),
  SIGNATURE_MAX_AGE_SECONDS: int(300),

  ALLOWED_ORIGINS: list(),
  ALLOW_UNAUTHENTICATED_READS: bool(false),

  STORAGE_DRIVER: z.enum(['json']).default('json'),
  DATA_DIR: z.string().optional().default('./data'),
  ARCHIVE_DELETES: bool(true),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Invalid environment configuration:\n${details}`);
  process.exit(1);
}

const env = parsed.data;

export const config = Object.freeze({
  env: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  port: env.PORT,
  logLevel: env.LOG_LEVEL,

  auth: Object.freeze({
    apiKey: env.INTERNAL_API_KEY,
    signingSecret: env.SIGNING_SECRET,
    signatureMaxAgeSeconds: env.SIGNATURE_MAX_AGE_SECONDS,
    allowUnauthenticatedReads: env.ALLOW_UNAUTHENTICATED_READS,
  }),

  allowedOrigins: env.ALLOWED_ORIGINS,

  storage: Object.freeze({
    driver: env.STORAGE_DRIVER,
    dataDir: path.resolve(process.cwd(), env.DATA_DIR),
    archiveDeletes: env.ARCHIVE_DELETES,
  }),
});

/** Startup sanity check. Fatal problems stop the boot in production. */
export function auditConfig() {
  const warnings = [];
  const fatal = [];

  if (!config.auth.apiKey || config.auth.apiKey.length < 24) {
    (config.isProduction ? fatal : warnings).push(
      'INTERNAL_API_KEY is missing or too short — the API would accept anonymous writes.'
    );
  }

  if (!config.auth.signingSecret) {
    warnings.push('SIGNING_SECRET is not set — payload signatures from the universal backend are not verified.');
  }

  if (config.auth.allowUnauthenticatedReads) {
    warnings.push('ALLOW_UNAUTHENTICATED_READS is on — anyone who can reach this port can read client records.');
  }

  if (config.allowedOrigins.length === 0) {
    warnings.push('ALLOWED_ORIGINS is empty — browser tools (the SGC Client System) will be blocked by CORS.');
  }

  return { warnings, fatal };
}
