// Database access: one shared connection pool plus a transaction helper.
import pg from 'pg';

// node-postgres converts some types in ways that cause bugs in this domain:
//   DATE    -> JS Date at local midnight (shifts a day across time zones)
//   NUMERIC -> string
//   BIGINT  -> string (e.g. COUNT(*))
// Dates stay 'YYYY-MM-DD' strings; numerics and counts become numbers.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => (v === null ? null : Number(v)));

let pool;

export function getPool() {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not set. Copy .env.example to .env and point it at a PostgreSQL database.');
    }
    pool = new pg.Pool({
      connectionString,
      // Serverless functions get one connection each; a local server gets a few.
      max: Number(process.env.PG_POOL_MAX ?? (process.env.VERCEL ? 1 : 10)),
      idleTimeoutMillis: 10_000,
    });
  }
  return pool;
}

export function query(text, params) {
  return getPool().query(text, params);
}

/**
 * Run `fn(client)` inside a transaction. `operator` is recorded by the audit
 * trigger as the user who made any changes (see migration 005). The setting is
 * transaction-local, so it cannot leak to another request on the same pooled
 * connection.
 */
export async function withTransaction(fn, { operator = 'system' } = {}) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_user', $1, true)", [operator]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (pool) {
    const p = pool;
    pool = undefined;
    await p.end();
  }
}
