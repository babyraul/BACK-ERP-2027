const { drizzle } = require('drizzle-orm/postgres-js');
const postgres = require('postgres');
require('dotenv').config();

const schema = require('./schema');
const relations = require('./relations');

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

// Configuración única del pool de conexiones a PostgreSQL
const queryClient = postgres(process.env.DATABASE_URL, {
  max: parsePositiveInt(process.env.DB_POOL_MAX, 10),
  idle_timeout: parseNonNegativeInt(process.env.DB_IDLE_TIMEOUT, 30),
  connect_timeout: parsePositiveInt(process.env.DB_CONNECT_TIMEOUT, 10),
});

// Instanciamos Drizzle ORM con nuestro esquema
const db = drizzle(queryClient, { schema: { ...schema, ...relations } });

let closePromise = null;

/**
 * Cierra el pool único de PostgreSQL de forma idempotente.
 * @param {number} timeoutSeconds
 */
function closeDb(timeoutSeconds = 5) {
  if (!closePromise) {
    closePromise = queryClient.end({ timeout: timeoutSeconds });
  }
  return closePromise;
}

module.exports = {
  db,
  queryClient,
  closeDb,
};
