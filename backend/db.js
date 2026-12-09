const mysql = require('mysql2/promise');

const host = process.env.DB_HOST || 'localhost';
const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
const allowPublicKeyRetrieval =
  process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true'
  && localHosts.has(host.toLowerCase());

if (process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true' && !localHosts.has(host.toLowerCase())) {
  console.warn(
    '[mysql] Ignoring DB_ALLOW_PUBLIC_KEY_RETRIEVAL for a non-local DB_HOST; use TLS or a trusted server public key.'
  );
}

const pool = mysql.createPool({
  host,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'bus_reservation_db',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  allowPublicKeyRetrieval,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

module.exports = pool;
