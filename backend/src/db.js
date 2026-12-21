const { Pool } = require('pg');

// Connection settings come from the standard PG* environment variables:
// PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE
const pool = new Pool({ max: 10, idleTimeoutMillis: 30000 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retries until PostgreSQL accepts connections (useful at container start). */
async function waitForDb({ retries = 15, delayMs = 2000 } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      console.log(`Database not ready (attempt ${attempt}/${retries}): ${err.message}`);
      if (attempt === retries) throw err;
      await sleep(delayMs);
    }
  }
}

/** Minimal schema migration: creates the table if it does not exist. */
async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id          SERIAL PRIMARY KEY,
      title       VARCHAR(200) NOT NULL,
      completed   BOOLEAN NOT NULL DEFAULT FALSE,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

const COLUMNS = 'id, title, completed, created_at AS "createdAt"';

const taskRepo = {
  async list() {
    const { rows } = await pool.query(`SELECT ${COLUMNS} FROM tasks ORDER BY id DESC`);
    return rows;
  },
  async create(title) {
    const { rows } = await pool.query(
      `INSERT INTO tasks (title) VALUES ($1) RETURNING ${COLUMNS}`,
      [title],
    );
    return rows[0];
  },
  async update(id, completed) {
    const { rows } = await pool.query(
      `UPDATE tasks SET completed = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, completed],
    );
    return rows[0] || null;
  },
  async remove(id) {
    const { rowCount } = await pool.query('DELETE FROM tasks WHERE id = $1', [id]);
    return rowCount > 0;
  },
};

const checkDb = () => pool.query('SELECT 1');

module.exports = { pool, taskRepo, checkDb, waitForDb, migrate };
