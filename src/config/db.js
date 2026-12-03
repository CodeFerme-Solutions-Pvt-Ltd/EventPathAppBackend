import pg from 'pg';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from AWS-backend root
dotenv.config({ path: path.join(__dirname, '../../.env') });

const { Pool } = pg;

const isProduction = process.env.NODE_ENV === 'production';
const useSSL = process.env.PGSSL === 'true' || isProduction;

const sharedPoolSettings = {
  max: parseInt(process.env.PGPOOL_MAX || '15', 10),
  min: parseInt(process.env.PGPOOL_MIN || '2', 10),
  idleTimeoutMillis: parseInt(process.env.PGPOOL_IDLE_TIMEOUT_MS || '30000', 10),
  connectionTimeoutMillis: parseInt(process.env.PGPOOL_CONN_TIMEOUT_MS || '5000', 10),
  statement_timeout: parseInt(process.env.PG_STATEMENT_TIMEOUT_MS || '15000', 10),
  query_timeout: parseInt(process.env.PG_QUERY_TIMEOUT_MS || '15000', 10),
  allowExitOnIdle: false,
};

const poolConfig = process.env.DATABASE_URL
  ? {
    connectionString: process.env.DATABASE_URL,
    ssl: useSSL ? { rejectUnauthorized: false } : false,
    ...sharedPoolSettings,
  }
  : {
    host: process.env.PGHOST || 'localhost',
    port: parseInt(process.env.PGPORT || '5432', 10),
    database: process.env.PGDATABASE || 'eventpath',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
    ssl: useSSL ? { rejectUnauthorized: false } : false,
    ...sharedPoolSettings,
  };

export const pool = new Pool(poolConfig);

let hasLoggedInitialConnect = false;
let poolClosed = false;

pool.on('connect', () => {
  if (!hasLoggedInitialConnect) {
    hasLoggedInitialConnect = true;
    console.log('[PostgreSQL] Database connection pool initialized.');
  }
});

pool.on('error', (err) => {
  console.error('[PostgreSQL] Unexpected error on idle client:', err.message);
});

export const query = (text, params) => pool.query(text, params);

/**
 * Gracefully and idempotently closes the PostgreSQL connection pool.
 */
export async function closePool() {
  if (poolClosed) return;
  poolClosed = true;
  await pool.end();
}

export default {
  pool,
  query,
  closePool,
};
