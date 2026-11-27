import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const SCHEMA_SQL = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
// Tables and indexes the schema declares, used to skip re-running it on every start.
const SCHEMA_OBJECTS = [...SCHEMA_SQL.matchAll(/CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS (\w+)/g)].map((match) => match[1]);
// Every write transaction takes this advisory lock first, so transactions run one at a time,
// exactly like SQLite's BEGIN IMMEDIATE did. Coin balances, auctions and trades rely on it.
const WRITE_LOCK_KEY = 72_746_001;
const INT8_OID = 20;
const NUMERIC_OID = 1700;

const placeholderCache = new Map();

// The code base writes SQLite-style `?` placeholders; Postgres wants `$1, $2, …`.
// Question marks inside quoted literals or identifiers are left untouched.
export function toPostgresPlaceholders(sql) {
  const cached = placeholderCache.get(sql);
  if (cached) return cached;
  let output = "";
  let index = 0;
  let quote = null;
  for (const char of sql) {
    if (quote) {
      if (char === quote) quote = null;
      output += char;
    } else if (char === "'" || char === "\"") {
      quote = char;
      output += char;
    } else if (char === "?") {
      index += 1;
      output += `$${index}`;
    } else {
      output += char;
    }
  }
  placeholderCache.set(sql, output);
  return output;
}

function isPostgresUrl(value) {
  return typeof value === "string" && /^postgres(?:ql)?:\/\//i.test(value);
}

function sslConfig(connectionString) {
  const host = parseConnectionUrl(connectionString).hostname;
  if (["localhost", "127.0.0.1", "::1"].includes(host) || process.env.DATABASE_SSL === "disable") return false;
  // Supabase signs its certificates with its own CA. Download it from
  // Project Settings → Database → SSL Configuration and point DATABASE_SSL_CA to it to get a
  // fully verified connection; otherwise the link is still encrypted but not authenticated.
  const caPath = process.env.DATABASE_SSL_CA;
  if (caPath) return { ca: readFileSync(resolve(caPath), "utf8"), rejectUnauthorized: true };
  return { rejectUnauthorized: false };
}

function parseConnectionUrl(connectionString) {
  try {
    return new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL est invalide. Si le mot de passe contient des caractères spéciaux, encodez-les (@ → %40, # → %23, / → %2F).");
  }
}

async function createPgDriver(connectionString) {
  const { default: pg } = await import("pg");
  // `sslmode` in the URL would override the ssl option below, so it is handled here instead.
  const url = parseConnectionUrl(connectionString);
  url.searchParams.delete("sslmode");
  const types = {
    getTypeParser(oid, format) {
      // BIGINT millisecond timestamps and COUNT(*) results must stay JS numbers.
      if ((oid === INT8_OID || oid === NUMERIC_OID) && format !== "binary") return Number;
      return pg.types.getTypeParser(oid, format);
    },
  };
  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: sslConfig(connectionString),
    types,
    // Serverless instances are many and short-lived: keep each one's share of connections small.
    max: Number(process.env.DATABASE_POOL_SIZE) || (process.env.VERCEL ? 3 : 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
  // Hosted poolers close idle connections; without a listener that error would crash Node.
  pool.on("error", (error) => console.error("Wiki Wonders database pool error:", error.message));
  const wrap = (client) => ({
    query: (text, params) => client.query(text, params),
    exec: (text) => client.query(text),
  });
  return {
    kind: "postgres",
    ...wrap(pool),
    async transaction(callback) {
      const client = await pool.connect();
      let releaseError;
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1)", [WRITE_LOCK_KEY]);
        const result = await callback(wrap(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          releaseError = rollbackError;
        }
        throw error;
      } finally {
        client.release(releaseError);
      }
    },
    close: () => pool.end(),
  };
}

async function createPgliteDriver(dataDir) {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const pglite = dataDir ? new PGlite(dataDir) : new PGlite();
  await pglite.waitReady;
  const wrap = (target) => ({
    async query(text, params) {
      const result = await target.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
    exec: (text) => target.exec(text),
  });
  return {
    kind: "pglite",
    ...wrap(pglite),
    // PGlite runs a single connection and holds an exclusive lock for the whole transaction.
    transaction: (callback) => pglite.transaction((tx) => callback(wrap(tx))),
    close: () => pglite.close(),
  };
}

/**
 * Opens the database.
 * - a `postgres://…` URL (or DATABASE_URL) → PostgreSQL / Supabase through `pg`;
 * - ":memory:" → throwaway in-memory PGlite (tests);
 * - any other path → PGlite persisted in that folder (local play without a Postgres server).
 */
export async function openDatabase(target = process.env.DATABASE_URL || resolve("data", "pglite")) {
  const driver = isPostgresUrl(target)
    ? await createPgDriver(target)
    : await createPgliteDriver(target === ":memory:" ? null : resolve(target));
  const transactionStore = new AsyncLocalStorage();
  // Inside withTransaction every query (including nested helpers such as notify or grantXp)
  // automatically runs on the transaction's connection.
  const executor = () => transactionStore.getStore() || driver;
  const query = (sql, params) => executor().query(toPostgresPlaceholders(sql), params);

  const db = {
    kind: driver.kind,
    async get(sql, ...params) {
      return (await query(sql, params)).rows[0];
    },
    async all(sql, ...params) {
      return (await query(sql, params)).rows;
    },
    async run(sql, ...params) {
      const result = await query(sql, params);
      return { changes: result.rowCount ?? 0, rows: result.rows };
    },
    async exec(sql) {
      await executor().exec(sql);
    },
    async transaction(callback) {
      if (transactionStore.getStore()) return callback();
      return driver.transaction((tx) => transactionStore.run(tx, callback));
    },
    close: () => driver.close(),
  };
  try {
    // ALTER TABLE … ENABLE ROW LEVEL SECURITY takes an exclusive lock even when nothing changes,
    // so the schema is only applied when a table, an index or RLS is missing. This matters on
    // Vercel, where every cold start opens the database again.
    if (!(await schemaIsCurrent(db))) await db.exec(SCHEMA_SQL);
  } catch (error) {
    await db.close().catch(() => {});
    throw error;
  }
  return db;
}

async function schemaIsCurrent(db) {
  const row = await db.get(`
    SELECT COUNT(*) AS ready
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relname = ANY(?) AND (c.relkind <> 'r' OR c.relrowsecurity)
  `, SCHEMA_OBJECTS);
  return row.ready === SCHEMA_OBJECTS.length;
}

export function withTransaction(db, callback) {
  return db.transaction(callback);
}

export function isUniqueViolation(error) {
  return error?.code === "23505";
}
