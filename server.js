'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const WINNERS_FILE = process.env.WINNERS_FILE
  ? path.resolve(process.env.WINNERS_FILE)
  : path.join(DATA_DIR, 'winners.csv');
const METRICS_FILE = process.env.METRICS_FILE
  ? path.resolve(process.env.METRICS_FILE)
  : path.join(DATA_DIR, 'metrics.ndjson');
const CONTENT_FILE = process.env.CONTENT_FILE
  ? path.resolve(process.env.CONTENT_FILE)
  : path.join(DATA_DIR, 'site-content.json');
const GOOGLE_CLIENT_ID = cleanText(process.env.GOOGLE_CLIENT_ID, 300);
const REQUIRE_GOOGLE_AUTH = process.env.REQUIRE_GOOGLE_AUTH === 'true';
const ADMIN_KEY = String(process.env.ADMIN_KEY || 'puzzle');
const GRID_SIZE = 10_000;
const MAX_ATTEMPTS = 3;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

const sessions = new Map();
const authSessions = new Map();
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID || undefined);
const metricTypes = new Set([
  'page_view',
  'puzzle_started',
  'puzzle_won',
  'puzzle_lost',
  'share',
  'performance',
  'engagement'
]);
const distractors = Array.from(
  '0OΟОօ°ºöóòôõøōơσ@#%&*+=?<>[]{}()/\\|:;!¡¿~^_-$€£¥₹©®™§¶¤¢' +
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijklmnpqrstuvwxyz' +
  '123456789αβγδεζηθικλμνξπρτυφχψωДЖИЙЛПФЦЧШЩЪЫЬЭЮЯ'
);

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 20_000) {
        reject(new Error('Request is too large.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new Error('Invalid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function buildBoard(targetIndex) {
  return Array.from({ length: GRID_SIZE }, (_, index) =>
    index === targetIndex
      ? 'o'
      : distractors[crypto.randomInt(distractors.length)]
  );
}

function cleanText(value, maxLength) {
  return String(value ?? '').trim().replace(/[\r\n\0]/g, ' ').slice(0, maxLength);
}

function average(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function readSiteContent() {
  try {
    return JSON.parse(await fs.promises.readFile(CONTENT_FILE, 'utf8'));
  } catch {
    return {
      currentChallenge: 'Odd One Out — Puzzle 1',
      previousChallenge: 'The opening round',
      previousWinners: [],
      nextWeek: { title: 'Puzzle 2', hint: 'A pattern is coming. Trust logic before instinct.' }
    };
  }
}

function getAuthSession(token) {
  const authSession = authSessions.get(String(token || ''));
  if (!authSession) return null;
  if (Date.now() > authSession.expiresAt) {
    authSessions.delete(authSession.token);
    return null;
  }
  return authSession;
}

async function recordMetric(event) {
  await fs.promises.mkdir(path.dirname(METRICS_FILE), { recursive: true });
  await fs.promises.appendFile(METRICS_FILE, JSON.stringify(event) + '\n', 'utf8');
}

async function buildAdminReport() {
  let lines = [];
  try {
    lines = (await fs.promises.readFile(METRICS_FILE, 'utf8')).split('\n').filter(Boolean);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const events = lines.flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const counts = Object.fromEntries([...metricTypes].map((type) => [type, 0]));
  const visitors = new Set();
  const loadTimes = [];
  const engagementTimes = [];
  const daily = new Map();

  for (const event of events) {
    if (counts[event.type] !== undefined) counts[event.type] += 1;
    if (event.visitorId) visitors.add(event.visitorId);
    if (event.type === 'performance' && Number.isFinite(event.value)) loadTimes.push(event.value);
    if (event.type === 'engagement' && Number.isFinite(event.value)) engagementTimes.push(event.value);
    const day = String(event.at || '').slice(0, 10);
    if (day) {
      const summary = daily.get(day) || { date: day, visits: 0, starts: 0, wins: 0, shares: 0 };
      if (event.type === 'page_view') summary.visits += 1;
      if (event.type === 'puzzle_started') summary.starts += 1;
      if (event.type === 'puzzle_won') summary.wins += 1;
      if (event.type === 'share') summary.shares += 1;
      daily.set(day, summary);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    totalVisits: counts.page_view,
    uniqueVisitors: visitors.size,
    puzzleStarts: counts.puzzle_started,
    wins: counts.puzzle_won,
    losses: counts.puzzle_lost,
    shares: counts.share,
    averageLoadMs: Math.round(average(loadTimes)),
    averageEngagementSeconds: Math.round(average(engagementTimes) / 1000),
    startRate: counts.page_view ? Math.round((counts.puzzle_started / counts.page_view) * 1000) / 10 : 0,
    winRate: counts.puzzle_started ? Math.round((counts.puzzle_won / counts.puzzle_started) * 1000) / 10 : 0,
    daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-30)
  };
}

function csvCell(value) {
  let text = cleanText(value, 200);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

async function appendWinner(session, email, phone) {
  await fs.promises.mkdir(path.dirname(WINNERS_FILE), { recursive: true });
  let needsHeader = false;
  try {
    const stats = await fs.promises.stat(WINNERS_FILE);
    needsHeader = stats.size === 0;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    needsHeader = true;
  }

  const header = 'user name,email,phonenumber,time taken\n';
  const timeTaken = `${(session.elapsedMs / 1000).toFixed(3)} seconds`;
  const row = [session.name, email, phone, timeTaken].map(csvCell).join(',') + '\n';
  await fs.promises.appendFile(WINNERS_FILE, (needsHeader ? header : '') + row, 'utf8');
}

function getSession(id) {
  const session = sessions.get(String(id || ''));
  if (!session) return null;
  if (Date.now() - session.startedAt > SESSION_TTL_MS) {
    sessions.delete(session.id);
    return null;
  }
  return session;
}

async function apiHandler(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { status: 'ok' });
  }

  if (req.method === 'GET' && pathname === '/api/bootstrap') {
    return sendJson(res, 200, {
      googleClientId: GOOGLE_CLIENT_ID || null,
      requireGoogleAuth: REQUIRE_GOOGLE_AUTH,
      content: await readSiteContent()
    });
  }

  if (req.method === 'POST' && pathname === '/api/auth/google') {
    if (!GOOGLE_CLIENT_ID) {
      return sendJson(res, 503, { error: 'Google sign-in is not configured yet.' });
    }
    if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
      return sendJson(res, 403, { error: 'Invalid sign-in request.' });
    }

    const body = await readJson(req);
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: cleanText(body.credential, 10_000),
        audience: GOOGLE_CLIENT_ID
      });
      const payload = ticket.getPayload();
      if (!payload || !payload.sub || !payload.email || payload.email_verified !== true) {
        return sendJson(res, 401, { error: 'Google could not verify this account.' });
      }
      const authSession = {
        token: crypto.randomUUID(),
        googleSubject: payload.sub,
        name: cleanText(payload.name || payload.given_name || 'Player', 80),
        email: cleanText(payload.email, 120),
        picture: cleanText(payload.picture, 500),
        expiresAt: Date.now() + SESSION_TTL_MS
      };
      authSessions.set(authSession.token, authSession);
      return sendJson(res, 200, {
        authToken: authSession.token,
        user: { name: authSession.name, email: authSession.email, picture: authSession.picture }
      });
    } catch {
      return sendJson(res, 401, { error: 'Google sign-in could not be verified.' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/metrics') {
    const body = await readJson(req);
    const type = cleanText(body.type, 40);
    const visitorId = cleanText(body.visitorId, 80);
    if (!metricTypes.has(type) || !/^[a-zA-Z0-9_-]{8,80}$/.test(visitorId)) {
      return sendJson(res, 400, { error: 'Invalid metric.' });
    }
    const numericValue = Number(body.value);
    await recordMetric({
      type,
      visitorId,
      value: Number.isFinite(numericValue) ? Math.max(0, Math.min(numericValue, 86_400_000)) : null,
      detail: cleanText(body.detail, 60),
      at: new Date().toISOString()
    });
    return sendJson(res, 202, { recorded: true });
  }

  if (req.method === 'POST' && pathname === '/api/admin/report') {
    const body = await readJson(req);
    if (!ADMIN_KEY) return sendJson(res, 503, { error: 'Set ADMIN_KEY before using reports.' });
    const supplied = Buffer.from(String(body.adminKey || ''));
    const expected = Buffer.from(ADMIN_KEY);
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
      return sendJson(res, 401, { error: 'Incorrect admin key.' });
    }
    return sendJson(res, 200, await buildAdminReport());
  }

  if (req.method === 'POST' && pathname === '/api/sessions') {
    const body = await readJson(req);
    const authSession = getAuthSession(body.authToken);
    if (REQUIRE_GOOGLE_AUTH && !authSession) {
      return sendJson(res, 401, { error: 'Sign in with Google to enter this challenge.' });
    }
    const name = authSession ? authSession.name : cleanText(body.name, 80);
    if (name.length < 2) return sendJson(res, 400, { error: 'Please enter your name.' });

    const targetIndex = crypto.randomInt(GRID_SIZE);
    const session = {
      id: crypto.randomUUID(),
      name,
      email: authSession ? authSession.email : '',
      googleSubject: authSession ? authSession.googleSubject : '',
      targetIndex,
      attempts: 0,
      startedAt: Date.now(),
      status: 'playing',
      elapsedMs: null,
      submitted: false
    };
    sessions.set(session.id, session);
    return sendJson(res, 201, {
      sessionId: session.id,
      board: buildBoard(targetIndex),
      attempts: MAX_ATTEMPTS,
      signedInEmail: session.email || null
    });
  }

  if (req.method === 'POST' && pathname === '/api/guess') {
    const body = await readJson(req);
    const session = getSession(body.sessionId);
    if (!session) return sendJson(res, 404, { error: 'This puzzle session has expired.' });
    if (session.status !== 'playing') {
      return sendJson(res, 409, { error: 'This puzzle has already finished.', status: session.status });
    }

    const index = Number(body.index);
    if (!Number.isInteger(index) || index < 0 || index >= GRID_SIZE) {
      return sendJson(res, 400, { error: 'Invalid grid selection.' });
    }

    session.attempts += 1;
    const remainingAttempts = MAX_ATTEMPTS - session.attempts;
    if (index === session.targetIndex) {
      session.status = 'won';
      session.elapsedMs = Date.now() - session.startedAt;
      return sendJson(res, 200, {
        correct: true,
        remainingAttempts,
        elapsedMs: session.elapsedMs
      });
    }

    if (remainingAttempts === 0) session.status = 'lost';
    return sendJson(res, 200, {
      correct: false,
      remainingAttempts,
      gameOver: session.status === 'lost'
    });
  }

  if (req.method === 'POST' && pathname === '/api/winners') {
    const body = await readJson(req);
    const session = getSession(body.sessionId);
    if (!session) return sendJson(res, 404, { error: 'This puzzle session has expired.' });
    if (session.status !== 'won') return sendJson(res, 403, { error: 'A winning puzzle is required.' });
    if (session.submitted) return sendJson(res, 409, { error: 'Winner details were already submitted.' });

    const email = cleanText(body.email, 120);
    const phone = cleanText(body.phone, 30);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { error: 'Please enter a valid email address.' });
    }
    if (!/^\+?[0-9 ()-]{7,20}$/.test(phone)) {
      return sendJson(res, 400, { error: 'Please enter a valid phone number.' });
    }

    await appendWinner(session, email, phone);
    session.submitted = true;
    return sendJson(res, 201, { saved: true });
  }

  return sendJson(res, 404, { error: 'Not found.' });
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml'
};

async function staticHandler(req, res, pathname) {
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relativePath);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const data = await fs.promises.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentTypes[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' ? 404 : 500);
    res.end(error.code === 'ENOENT' ? 'Not found' : 'Server error');
  }
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) await apiHandler(req, res, url.pathname);
      else if (req.method === 'GET' || req.method === 'HEAD') await staticHandler(req, res, url.pathname);
      else sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { error: error.message || 'Server error.' });
      else res.end();
    }
  });
}

if (require.main === module) {
  createServer().listen(PORT, () => {
    console.log(`Odd One Out is running at http://localhost:${PORT}`);
  });
}

module.exports = { createServer, sessions, authSessions, WINNERS_FILE, METRICS_FILE };
