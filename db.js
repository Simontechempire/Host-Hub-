const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS projects (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      repo_url TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'web-service',
      start_command TEXT NOT NULL DEFAULT 'npm start',
      subdomain TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'created',
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS deploys (
      id SERIAL PRIMARY KEY,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'building',
      logs TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
  console.log('Host Hub DB ready');
}

module.exports = { pool, initDb };
