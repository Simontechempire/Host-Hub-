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
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const JWT_SECRET = process.env.JWT_SECRET || 'hosthub_secret';
const PORT = process.env.PORT || 5000;
const APP_PORT = process.env.APP_PORT || 3000;

// ---------- Helpers ----------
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

// Block dangerous shell chars in user input - prevents command injection
function safeShell(str) {
  return String(str || '').replace(/["`$\\;|&<>!]/g, '');
}
function isValidRepo(url) {
  // Only allow https GitHub URLs, no shell tricks
  return /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?\/?$/.test(String(url || '').trim());
}
function isValidBranch(b) {
  return /^[A-Za-z0-9_.\-\/]+$/.test(String(b || 'main'));
}
function isValidStart(cmd) {
  // Allow only safe start commands
  const c = String(cmd || 'npm start').trim();
  return /^[a-zA-Z0-9\s\-_.\/:]+$/.test(c) && c.length < 200;
}
function runCmd(cmd) {
  return new Promise((resolve) => {
    exec(cmd, { maxBuffer: 1024 * 1024 * 20, timeout: 10 * 60 * 1000 }, (err, stdout, stderr) => {
      resolve({ err, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}
function envToDockerArgs(env) {
  if (!env || typeof env !== 'object') return '';
  return Object.entries(env).slice(0, 30).map(([k, v]) => {
    const key = String(k).replace(/[^A-Z0-9_]/gi, '').toUpperCase();
    const val = String(v).replace(/["`$\\]/g, '');
    if (!key) return '';
    return ` -e ${key}="${val}"`;
  }).join('');
}

// ---------- Auth ----------

// SIGNUP - real
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Invalid email' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const hash = await bcrypt.hash(password, 10);
    const r = await pool.query(
      'INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email',
      [name.trim(), email.toLowerCase().trim(), hash]
    );
    const token = jwt.sign({ id: r.rows[0].id, email: r.rows[0].email }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ user: r.rows[0], token });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Email already exists' });
    res.status(500).json({ error: 'Signup failed' });
  }
});

// LOGIN - real
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const r = await pool.query('SELECT * FROM users WHERE email=$1', [email.toLowerCase().trim()]);
    if (!r.rows[0]) return res.status(400).json({ error: 'User not found' });
    const ok = await bcrypt.compare(password, r.rows[0].password_hash);
    if (!ok) return res.status(400).json({ error: 'Wrong password' });
    const token = jwt.sign({ id: r.rows[0].id, email: r.rows[0].email }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ user: { id: r.rows[0].id, name: r.rows[0].name, email: r.rows[0].email }, token });
  } catch { res.status(500).json({ error: 'Login failed' }); }
});

// ME - for dashboard header
app.get('/api/auth/me', auth, async (req, res) => {
  const r = await pool.query('SELECT id,name,email,created_at FROM users WHERE id=$1', [req.user.id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'User not found' });
  res.json(r.rows[0]);
});

// ---------- Projects ----------

// CREATE PROJECT - real, now saves branch + env
app.post('/api/projects', auth, async (req, res) => {
  try {
    const { name, repo_url, type, start_command, branch, env } = req.body;
    if (!name || !repo_url) return res.status(400).json({ error: 'Name and repo required' });
    if (!isValidRepo(repo_url)) return res.status(400).json({ error: 'Repo must be https://github.com/username/repo' });
    if (!isValidBranch(branch || 'main')) return res.status(400).json({ error: 'Invalid branch name' });
    if (!isValidStart(start_command || 'npm start')) return res.status(400).json({ error: 'Invalid start command' });
    if (!['web-service','static-site','background-worker'].includes(type || 'web-service')) return res.status(400).json({ error: 'Invalid project type' });

    const cleanName = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40);
    const subdomain = cleanName + '-' + Date.now().toString().slice(-4);
    const envJson = env && typeof env === 'object' ? JSON.stringify(env) : '{}';

    const r = await pool.query(
      'INSERT INTO projects(user_id,name,repo_url,type,start_command,branch,env_json,subdomain) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [req.user.id, name.trim(), repo_url.trim(), type || 'web-service', (start_command || 'npm start').trim(), (branch || 'main').trim(), envJson, subdomain]
    );
    res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Create project failed' });
  }
});

// LIST MY PROJECTS - real
app.get('/api/projects', auth, async (req, res) => {
  const r = await pool.query('SELECT * FROM projects WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id]);
  res.json(r.rows);
});

// GET ONE PROJECT - real, checks ownership
app.get('/api/projects/:id', auth, async (req, res) => {
  const r = await pool.query('SELECT * FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'Project not found' });
  res.json(r.rows[0]);
});

// UPDATE PROJECT - real (edit start command / branch / env)
app.put('/api/projects/:id', auth, async (req, res) => {
  try {
    const { start_command, branch, env, type } = req.body;
    const p = await pool.query('SELECT * FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
    const updates = [];
    const vals = [];
    let i = 1;
    if (start_command && isValidStart(start_command)) { updates.push(`start_command=$${i++}`); vals.push(start_command.trim()); }
    if (branch && isValidBranch(branch)) { updates.push(`branch=$${i++}`); vals.push(branch.trim()); }
    if (env && typeof env === 'object') { updates.push(`env_json=$${i++}`); vals.push(JSON.stringify(env)); }
    if (type && ['web-service','static-site','background-worker'].includes(type)) { updates.push(`type=$${i++}`); vals.push(type); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    vals.push(req.params.id, req.user.id);
    const r = await pool.query(`UPDATE projects SET ${updates.join(', ')} WHERE id=$${i++} AND user_id=$${i++} RETURNING *`, vals);
    res.json(r.rows[0]);
  } catch { res.status(500).json({ error: 'Update failed' }); }
});

// DELETE PROJECT - real, stops Docker + deletes folder + DB
app.delete('/api/projects/:id', auth, async (req, res) => {
  try {
    const p = await pool.query('SELECT * FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
    const containerName = `hosthub-${req.params.id}`;
    const workDir = path.join(__dirname, 'deployments', String(req.params.id));
    await runCmd(`docker stop ${containerName} || true; docker rm ${containerName} || true; rm -rf "${workDir}"`);
    await pool.query('DELETE FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    res.json({ ok: true, message: 'Project deleted' });
  } catch { res.status(500).json({ error: 'Delete failed' }); }
});

// ---------- Deploy / Lifecycle ----------

// DEPLOY - real Docker deploy, now uses branch + env
app.post('/api/projects/:id/deploy', auth, async (req, res) => {
  try {
    const { id } = req.params;
    const p = await pool.query('SELECT * FROM projects WHERE id=$1 AND user_id=$2', [id, req.user.id]);
    if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
    const project = p.rows[0];
    const branch = safeShell(project.branch || 'main');
    const repo = project.repo_url; // already validated on create
    let envObj = {};
    try { envObj = JSON.parse(project.env_json || '{}'); } catch {}
    const envArgs = envToDockerArgs(envObj);

    const d = await pool.query(
      'INSERT INTO deploys(project_id,status,logs) VALUES($1,$2,$3) RETURNING *',
      [id, 'building', `Starting build...\nBranch: ${branch}\nRepo: ${repo}\n`]
    );
    const deployId = d.rows[0].id;
    await pool.query('UPDATE projects SET status=$1 WHERE id=$2', ['building', id]);

    const workDir = path.join(__dirname, 'deployments', String(project.id));
    const containerName = `hosthub-${project.id}`;

    // Build in background - do not block response
    const cmd = `
      rm -rf "${workDir}" && mkdir -p "${workDir}" &&
      git clone --branch ${branch} "${repo}" "${workDir}" &&
      docker stop ${containerName} || true &&
      docker rm ${containerName} || true &&
      docker build -t ${containerName} "${workDir}" &&
      docker run -d --name ${containerName} --restart always${envArgs} -p 0:${APP_PORT} ${containerName}
    `;

    exec(cmd, { maxBuffer: 1024 * 1024 * 20, timeout: 10 * 60 * 1000 }, async (err, stdout, stderr) => {
      const logs = (stdout || '') + '\n' + (stderr || '');
      try {
        if (err) {
          await pool.query('UPDATE deploys SET status=$1, logs=$2 WHERE id=$3', ['failed', logs.slice(0, 15000), deployId]);
          await pool.query('UPDATE projects SET status=$1 WHERE id=$2', ['failed', id]);
        } else {
          await pool.query('UPDATE deploys SET status=$1, logs=$2 WHERE id=$3', ['live', logs.slice(0, 15000) + '\nDEPLOY LIVE', deployId]);
          await pool.query('UPDATE projects SET status=$1 WHERE id=$2', ['live', id]);
        }
      } catch (e) { console.error('Deploy update failed', e); }
    });

    res.json({ deploy: d.rows[0], message: 'Deploy started' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Deploy failed to start' });
  }
});

// STOP - real
app.post('/api/projects/:id/stop', auth, async (req, res) => {
  const p = await pool.query('SELECT * FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
  await runCmd(`docker stop hosthub-${req.params.id} || true`);
  await pool.query('UPDATE projects SET status=$1 WHERE id=$2', ['created', req.params.id]);
  res.json({ ok: true, message: 'Stopped' });
});

// RESTART - real
app.post('/api/projects/:id/restart', auth, async (req, res) => {
  const p = await pool.query('SELECT * FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
  const { err, stdout, stderr } = await runCmd(`docker restart hosthub-${req.params.id} || docker start hosthub-${req.params.id} || true`);
  await pool.query('UPDATE projects SET status=$1 WHERE id=$2', ['live', req.params.id]);
  res.json({ ok: true, logs: (stdout + stderr).slice(0, 2000) });
});

// GET LOGS - real, ownership checked via project
app.get('/api/projects/:id/deploys', auth, async (req, res) => {
  const p = await pool.query('SELECT id FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
  const r = await pool.query('SELECT * FROM deploys WHERE project_id=$1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  res.json(r.rows);
});

// Live container logs - real docker logs
app.get('/api/projects/:id/container-logs', auth, async (req, res) => {
  const p = await pool.query('SELECT id FROM projects WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!p.rows[0]) return res.status(404).json({ error: 'Project not found' });
  const { stdout, stderr } = await runCmd(`docker logs --tail 100 hosthub-${req.params.id} 2>&1 || echo "Container not running"`);
  res.json({ logs: (stdout + stderr).slice(0, 10000) });
});

app.get('/api/health', (req, res) => res.json({ status: 'Host Hub API live', time: new Date().toISOString() }));

// 404 for unknown API
app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found' }));

initDb().then(() => {
  app.listen(PORT, () => console.log(`Host Hub API running on port ${PORT}`));
}).catch(e => {
  console.error('DB init failed:', e);
  process.exit(1);
});
