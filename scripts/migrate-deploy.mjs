#!/usr/bin/env node
// Applies pending Prisma migrations during a deployment build.
//
// - Preview builds on Vercel skip migrations, so a branch can never change the production schema.
//   Set RUN_MIGRATIONS=true or false to override this in any environment.
// - DIRECT_URL, when set, is used instead of DATABASE_URL. Point it at the database directly
//   (not through a connection pooler such as PgBouncer, which migrations cannot run through).
// - Connection errors that clear up on their own (database waking up, every connection slot
//   briefly in use) are retried with backoff instead of failing the build at once.
import { spawn } from 'node:child_process';

const RETRYABLE = [
  /remaining connection slots are reserved/i,
  /too many (?:clients|connections)/i,
  /\bP1001\b/,
  /\bP1002\b/,
  /\bP1017\b/,
  /Can't reach database server/i,
  /Timed out (?:fetching|trying to acquire)/i,
  /connection (?:reset|refused|terminated)/i,
];

function shouldMigrate() {
  const flag = process.env.RUN_MIGRATIONS?.trim().toLowerCase();
  if (flag === 'true') return { run: true };
  if (flag === 'false') return { run: false, reason: 'RUN_MIGRATIONS=false' };
  if (process.env.VERCEL && process.env.VERCEL_ENV !== 'production') {
    return { run: false, reason: `Vercel ${process.env.VERCEL_ENV ?? 'non-production'} build` };
  }
  return { run: true };
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function runPrisma(env) {
  return new Promise((resolve) => {
    let output = '';
    const child = spawn('npx', ['--no-install', 'prisma', 'migrate', 'deploy'], {
      env,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
    });
    child.on('error', (error) => resolve({ code: 1, output: String(error) }));
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
  });
}

async function main() {
  const decision = shouldMigrate();
  if (!decision.run) {
    console.log(`[migrate] Skipping prisma migrate deploy (${decision.reason}).`);
    return;
  }

  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error(
      '[migrate] DATABASE_URL is not set. Add it in your hosting provider\'s environment variables ' +
        '(on Vercel: Settings → Environment Variables, ticked for this environment), then rebuild.',
    );
    process.exit(1);
  }
  if (process.env.DIRECT_URL) console.log('[migrate] Using DIRECT_URL for migrations.');

  const attempts = positiveInteger(process.env.MIGRATE_RETRIES, 5);
  let delayMs = 5_000;
  for (let attempt = 1; ; attempt++) {
    const { code, output } = await runPrisma({ ...process.env, DATABASE_URL: url });
    if (code === 0) return;

    const retryable = RETRYABLE.some((pattern) => pattern.test(output));
    if (!retryable || attempt >= attempts) {
      if (/remaining connection slots are reserved|too many (?:clients|connections)/i.test(output)) {
        console.error(
          '[migrate] The database has no free connections. Close idle sessions (pg_stat_activity), stop local ' +
            'servers or GUI clients using this database, or use a plan with more connections.',
        );
      }
      process.exit(code);
    }
    console.warn(`[migrate] Attempt ${attempt}/${attempts} failed with a temporary error; retrying in ${delayMs / 1000}s.`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    delayMs = Math.min(delayMs * 2, 30_000);
  }
}

main().catch((error) => {
  console.error('[migrate]', error);
  process.exit(1);
});
