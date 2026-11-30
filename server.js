require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const { pool, initDb } = require('./db');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const JWT_SECRET = process.env.JWT_SECRET || 'hosthub_secret';
const PORT = process.env.PORT || 5000;

// Auth middleware - real JWT
function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// SIGNUP - real
app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });
  const hash = await bcrypt.hash(password, 10);
  try {
    const r = await pool.query(
      'INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email',
      [name, email.toLowerCase(), hash]
    );
    const token = jwt.sign({ id: r.rows[0].id, email }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ user: r.rows[0], token });
  } catch (e) {
    res.status(400).json({ error: 'Email already exists' });
  }
});

// LOGIN - real
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  const r = await pool.query('SELECT * FROM users WHERE email=$1', [email.toLowerCase()]);
  if (!r.rows[0]) return res.status(400).json({ error: 'User not found' });
  const ok = await bcrypt.compare(password, r.rows[0].password_hash);
  if (!ok) return res.status(400).json({ error: 'Wrong password' });
  const token = jwt.sign({ id: r.rows[0].id, email }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ user: { id: r.rows[0].id, name: r.rows[0].name, email: r.rows[0].email }, token });
});

// CREATE PROJECT - real
app.post('/api/projects', auth, async (req, res) => {
  const { name, repo_url, type, start_command } = req.body;
  if (!name || !repo_url) return res.status(400).json({ error: 'Name and repo required' });
  const subdomain = name.toLowerCase().replace(/[^a-z0-9-]/g, '-') + '-' + Date.now().toString().slice(-4);
  const r = await pool.query(
    'INSERT INTO projects(user_id,name,repo_url,type,start_command,subdomain) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
    [req.user.id, name, repo_url, type || 'web-service', start_command || 'npm start', subdomain]
  );
  res.json(r.rows[0]);
});

// LIST MY PROJECTS - real
app.get('/api/projects', auth, async (req, res) => {
  const r = await pool.query('SELECT * FROM projects WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id]);
  res.json(r.rows);
});

// DEPLOY - real Docker deploy
app.post('/api/projects/:id/deploy', auth, async (req, res) => {
  const { id } = req.params;
  const p = await pool.query('SELECT * FROM projects WHERE id=$1 AND user_id=$2', [id, req.user.id]);
  if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
  const project = p.rows[0];

  const d = await pool.query(
    'INSERT INTO deploys(project_id,status,logs) VALUES($1,$2,$3) RETURNING *',
    [id, 'building', 'Starting build...\n']
  );

  // Real deploy in background - clone, build, run in Docker
  const deployId = d.rows[0].id;
  const workDir = path.join(__dirname, 'deployments', String(project.id));
  const containerName = `hosthub-${project.id}`;

  const cmd = `
    rm -rf "${workDir}" && mkdir -p "${workDir}" &&
    git clone "${project.repo_url}" "${workDir}" &&
    docker stop ${containerName} || true &&
    docker rm ${containerName} || true &&
    docker build -t ${containerName} "${workDir}" &&
    docker run -d --name ${containerName} --restart always -p 0:${process.env.APP_PORT || 3000} ${containerName}
  `;

  exec(cmd, { maxBuffer: 1024 * 1024 * 10 }, async (err, stdout, stderr) => {
    const logs = (stdout || '') + '\n' + (stderr || '');
    if (err) {
      await pool.query('UPDATE deploys SET status=$1, logs=$2 WHERE id=$3', ['failed', logs.slice(0, 10000), deployId]);
      await pool.query('UPDATE projects SET status=$1 WHERE id=$2', ['failed', id]);
    } else {
      await pool.query('UPDATE deploys SET status=$1, logs=$2 WHERE id=$3', ['live', logs.slice(0, 10000) + '\nDEPLOY LIVE', deployId]);
      await pool.query('UPDATE projects SET status=$1 WHERE id=$2', ['live', id]);
    }
  });

  res.json({ deploy: d.rows[0], message: 'Deploy started' });
});

// GET LOGS - real
app.get('/api/projects/:id/deploys', auth, async (req, res) => {
  const r = await pool.query('SELECT * FROM deploys WHERE project_id=$1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  res.json(r.rows);
});

app.get('/api/health', (req, res) => res.json({ status: 'Host Hub API live' }));

initDb().then(() => {
  app.listen(PORT, () => console.log(`Host Hub API running on port ${PORT}`));
});
