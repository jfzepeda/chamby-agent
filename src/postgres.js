// Robust PostgreSQL pool with failover + keepalive & smarter retries
import pg from "pg";
import dotenv from "dotenv";
dotenv.config();
const { Pool } = pg;

// ---------------------------------------------------------------------------
// Build config from env (supports either DATABASE_URL or individual PG_* vars)
// Primary:  DATABASE_URL  or PG_*
// Secondary: SECONDARY_DATABASE_URL or PG2_*
// Adds TCP keepalive and sane timeouts for serverless DBs (Railway/Neon/etc.)
// ---------------------------------------------------------------------------
function buildConfig(prefix) {
  // prefix 'PG' or 'PG2'
  const urlKey = prefix === "PG" ? "DATABASE_URL" : "SECONDARY_DATABASE_URL";
  const fromUrl = process.env[urlKey];

  const isProd = process.env.NODE_ENV === "production";

  // common options applied in both URL and discrete-var modes
  const base = {
    ssl: isProd ? { rejectUnauthorized: false } : false,
    // Keep TCP alive to avoid idle disconnects by proxies / serverless DBs
    keepAlive: true,
    keepAliveInitialDelayMillis: Number(
      process.env.PG_KEEPALIVE_DELAY_MS || 10000
    ),

    // Connection + pool tuning
    connectionTimeoutMillis: Number(process.env.PG_CONN_TIMEOUT_MS || 15000),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    max: Number(process.env.PG_POOL_MAX || 10),

    // Recycle connections periodically (helps with long-lived sockets)
    maxUses: Number(process.env.PG_POOL_MAX_USES || 100),

    // Per-connection defaults supported by node-postgres
    query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 0), // 0 = no client-side query timeout
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 0), // 0 = no server-side statement timeout

    allowExitOnIdle: true,
    application_name: process.env.PG_APP_NAME || "yssm-backend",
  };

  if (fromUrl) {
    return {
      connectionString: fromUrl,
      ...base,
    };
  }

  // Fallback to discrete vars like PG_HOST/PG2_HOST
  const get = (k, d) => process.env[`${prefix}_${k}`] ?? d;

  return {
    user: get("USER"),
    host: get("HOST"),
    database: get("DATABASE"),
    password: get("PASSWORD"),
    port: Number(get("PORT", 5432)),
    ...base,
  };
}

function hasBasicConfig(prefix) {
  const urlKey = prefix === "PG" ? "DATABASE_URL" : "SECONDARY_DATABASE_URL";
  if (process.env[urlKey]) return true;
  // Check discrete keys minimally: HOST + DATABASE + USER
  return (
    !!process.env[`${prefix}_HOST`] &&
    !!process.env[`${prefix}_DATABASE`] &&
    !!process.env[`${prefix}_USER`]
  );
}

// Verify essential env for primary; don't hard exit, just log.
(function verifyEnv() {
  if (!hasBasicConfig("PG")) {
    console.error(
      "[DB] Variables primarias incompletas. Define DATABASE_URL o PG_*"
    );
  }
})();

// Pools
const primaryPool = hasBasicConfig("PG") ? new Pool(buildConfig("PG")) : null;
const secondaryPool =
  hasBasicConfig("PG2") || process.env.SECONDARY_DATABASE_URL
    ? new Pool(buildConfig("PG2"))
    : null;

let activePool = null;
let activeName = null; // 'primary' | 'secondary'

function attachPoolListeners(pool, name) {
  if (!pool) return;
  pool.on("error", (err) => {
    console.error(`[DB] Pool ${name} error:`, err.code || "", err.message);
    if (isConnError(err)) {
      // attempt failover in background; next query will retry
      tryFailover();
    }
  });
}

attachPoolListeners(primaryPool, "primary");
attachPoolListeners(secondaryPool, "secondary");

function isConnError(err) {
  if (!err) return false;
  const transient = [
    "ECONNREFUSED",
    "ETIMEDOUT",
    "ENOTFOUND",
    "EAI_AGAIN",
    "ECONNRESET",
    "ENETUNREACH",
  ];
  // admin_shutdown, crash, connection failures, connection does not exist
  const pgStates = ["57P01", "57P02", "08006", "08001", "08003"];
  const msg = (err.message || "").toLowerCase();
  return (
    transient.includes(err.code) ||
    pgStates.includes(err.code) ||
    msg.includes("timeout") ||
    msg.includes("terminated unexpectedly") ||
    msg.includes("server closed the connection unexpectedly") ||
    msg.includes("client has encountered a connection error")
  );
}

function timeout(ms) {
  return new Promise((_, rej) =>
    setTimeout(() => rej(new Error("connect-timeout")), ms)
  );
}

async function testPool(pool, label, ms) {
  if (!pool) return { ok: false, err: new Error("Pool not configured") };
  const t = Number(
    process.env.PG_TEST_TIMEOUT_MS || process.env.PG_CONN_TIMEOUT_MS || 12000
  );
  const deadline = typeof ms === "number" ? ms : t;
  try {
    // race query with timeout to avoid hanging
    await Promise.race([pool.query("SELECT 1"), timeout(deadline)]);
    return { ok: true };
  } catch (err) {
    console.error(`[DB] Test fallo en ${label}:`, err.code || "", err.message);
    return { ok: false, err };
  }
}

async function switchTo(pool, name) {
  if (!pool) return false;
  activePool = pool;
  activeName = name;
  console.warn(`[DB] Pool activo -> ${name.toUpperCase()}`);
  return true;
}

async function tryFailover() {
  if (activeName !== "secondary" && secondaryPool) {
    const r = await testPool(secondaryPool, "secundaria");
    if (r.ok) return switchTo(secondaryPool, "secondary");
  }
  if (primaryPool) {
    const r = await testPool(primaryPool, "primaria");
    if (r.ok) return switchTo(primaryPool, "primary");
  }
  return false;
}

// Initial selection
const initPromise = (async () => {
  const p = await testPool(primaryPool, "primaria");
  if (p.ok) {
    await switchTo(primaryPool, "primary");
    return;
  }
  const s = await testPool(secondaryPool, "secundaria");
  if (s.ok) {
    await switchTo(secondaryPool, "secondary");
    return;
  }
  console.error(
    "[DB] Ninguna base de datos disponible en el arranque. Se reintentará en segundo plano."
  );
})();

// Background health-check to auto-heal and fail back
const HEALTH_EVERY_MS = Number(process.env.PG_HEALTHCHECK_MS || 30000);
setInterval(async () => {
  const poolNow =
    activeName === "primary"
      ? primaryPool
      : activeName === "secondary"
      ? secondaryPool
      : null;
  const res = await testPool(poolNow, `activa:${activeName}`);
  if (!res.ok) {
    console.warn("[DB] Activa no responde, intentando failover...");
    await tryFailover();
    return;
  }
  // If on secondary, try to fail back to primary when healthy
  if (activeName === "secondary" && primaryPool) {
    const p = await testPool(primaryPool, "primaria");
    if (p.ok) await switchTo(primaryPool, "primary");
  }
}, HEALTH_EVERY_MS);

async function q(text, params = []) {
  await initPromise; // ensure initial attempt done
  if (!activePool) {
    // Try on-demand failover before giving up
    const ok = await tryFailover();
    if (!ok) throw new Error("No hay base de datos disponible");
  }
  try {
    return await activePool.query(text, params);
  } catch (err) {
    if (isConnError(err)) {
      console.warn(
        "[DB] Error de conexión, intentando failover y reintento...",
        err.code || "",
        err.message
      );
      const switched = await tryFailover();
      // Even if we didn't switch, a successful testPool refreshes the client
      if (!switched && activePool) await testPool(activePool, "reintento");
      return activePool.query(text, params);
    }
    throw err;
  }
}

export const pool = () => activePool;
export { q };
