const mysql = require('mysql2/promise');

const host = process.env.DB_HOST;
const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
const allowPublicKeyRetrieval =
  process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true'
  && typeof host === 'string'
  && localHosts.has(host.toLowerCase());

if (
  process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true'
  && (typeof host !== 'string' || !localHosts.has(host.toLowerCase()))
) {
  console.warn(
    '[mysql] Ignoring DB_ALLOW_PUBLIC_KEY_RETRIEVAL for a non-local DB_HOST; use TLS or a trusted server public key.'
  );
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: process.env.DB_SSL === 'true'
    ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
    : undefined,
  allowPublicKeyRetrieval,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

module.exports = pool;
