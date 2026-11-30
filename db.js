const { Pool } = require('pg');
require('dotenv').config();

// Render gives DATABASE_URL like postgres://user:pass@host:5432/db
// Local docker gives postgres://postgres:password@localhost:5432/hosthub
const connectionString = process.env.DATABASE_URL || 'postgres://postgres:password@localhost:5432/hosthub';
const isRender = !!process.env.RENDER || connectionString.includes('render.com') || connectionString.includes('onrender.com');

const pool = new Pool({
  connectionString,
  // Render Postgres REQUIRES SSL, local Docker does NOT
  ssl: isRender ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

async function initDb(retries = 10) {
  for (let i = 1; i <= retries; i++) {
    try {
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
          branch TEXT NOT NULL DEFAULT 'main',
          env_json TEXT NOT NULL DEFAULT '{}',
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
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS branch TEXT NOT NULL DEFAULT 'main';
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS env_json TEXT NOT NULL DEFAULT '{}';
      `);
      console.log('Host Hub DB ready');
      return;
    } catch (e) {
      console.log(`DB not ready yet, retry ${i}/${retries} - ${e.message}`);
      if (i === retries) throw e;
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

module.exports = { pool, initDb };
