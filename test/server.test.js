'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-one-out-'));
process.env.WINNERS_FILE = path.join(testDir, 'winners.csv');
process.env.METRICS_FILE = path.join(testDir, 'metrics.ndjson');
process.env.CHALLENGES_FILE = path.join(testDir, 'challenges.json');
process.env.ADMIN_KEY = 'test-admin-secret';

const { createServer, WINNERS_FILE } = require('../server');

let server;
let origin;

test.before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(testDir, { recursive: true, force: true });
});

async function post(route, body) {
  const response = await fetch(origin + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

test('serves the site and creates a 100 by 100 board with one lowercase o', async () => {
  const page = await fetch(origin + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Odd One Out/);

  const result = await post('/api/sessions', { name: 'Puzzle Tester' });
  assert.equal(result.status, 201);
  assert.equal(result.body.board.length, 10_000);
  assert.equal(result.body.board.filter((symbol) => symbol === 'o').length, 1);
  assert.equal(result.body.attempts, 3);
});

test('serves challenge-hub configuration without exposing admin configuration', async () => {
  const response = await fetch(origin + '/api/bootstrap');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.googleClientId, null);
  assert.equal(data.requireGoogleAuth, false);
  assert.equal(data.platform.liveChallenge.title, 'Odd One Out — Puzzle 1');
  assert.equal(Object.hasOwn(data, 'adminKey'), false);
});

test('ends a session after exactly three wrong clicks', async () => {
  const created = await post('/api/sessions', { name: 'Three Clicks' });
  const target = created.body.board.indexOf('o');
  const wrong = [0, 1, 2, 3].filter((index) => index !== target).slice(0, 3);

  for (let click = 0; click < wrong.length; click += 1) {
    const result = await post('/api/guess', {
      sessionId: created.body.sessionId,
      index: wrong[click]
    });
    assert.equal(result.body.remainingAttempts, 2 - click);
    assert.equal(result.body.gameOver, click === 2);
  }
});

test('records a verified winner in the requested CSV columns', async () => {
  const created = await post('/api/sessions', { name: 'Ada Winner' });
  const target = created.body.board.indexOf('o');
  const guess = await post('/api/guess', {
    sessionId: created.body.sessionId,
    index: target
  });
  assert.equal(guess.body.correct, true);
  assert.ok(guess.body.elapsedMs >= 0);

  const saved = await post('/api/winners', {
    sessionId: created.body.sessionId,
    email: 'ada@example.com',
    phone: '+91 98765 43210'
  });
  assert.equal(saved.status, 201);

  const csv = fs.readFileSync(WINNERS_FILE, 'utf8');
  assert.match(csv, /^challenge,user name,email,phonenumber,time taken\n/);
  assert.match(csv, /"Odd One Out — Puzzle 1","Ada Winner","ada@example.com","'\+91 98765 43210","[\d.]+ seconds"/);
});

test('admin can create, schedule, and run a visual phrase challenge', async () => {
  const created = await post('/api/admin/challenges', {
    adminKey: 'test-admin-secret',
    challenge: {
      title: 'Rebus Round',
      type: 'visual-phrase',
      status: 'draft',
      description: 'Decode the clue.',
      instructions: 'Type the hidden phrase.',
      attempts: 2,
      visualClue: 'HEAD\nHEELS',
      answer: 'head over heels',
      publicHint: 'Love is in the layout.'
    }
  });
  assert.equal(created.status, 200);
  const challengeId = created.body.challenge.id;

  const upcoming = await post('/api/admin/challenges', {
    adminKey: 'test-admin-secret',
    challenge: {
      title: 'Logic Ladder', type: 'symbol-grid', status: 'draft', description: 'Climb carefully.',
      instructions: 'Find the target.', attempts: 3, targetSymbol: 'x', publicHint: 'Every rung matters.'
    }
  });
  const upcomingId = upcoming.body.challenge.id;

  const selected = await post('/api/admin/selection', {
    adminKey: 'test-admin-secret',
    liveChallengeId: challengeId,
    nextChallengeId: upcomingId
  });
  assert.equal(selected.status, 200);

  const winner = await post('/api/admin/winners', {
    adminKey: 'test-admin-secret', challengeId: 'odd-one-out-1',
    winner: { name: 'First Champion', result: '4.200 sec' }
  });
  assert.equal(winner.status, 200);

  const publicState = await fetch(origin + '/api/bootstrap').then((response) => response.json());
  assert.equal(publicState.platform.previousChallenge.winners[0].name, 'First Champion');
  assert.equal(publicState.platform.nextChallenge.title, 'Logic Ladder');
  assert.equal(publicState.platform.nextChallenge.hint, 'Every rung matters.');

  const session = await post('/api/sessions', { name: 'Rebus Tester' });
  assert.equal(session.body.challenge.type, 'visual-phrase');
  assert.equal(Object.hasOwn(session.body.challenge, 'answer'), false);
  assert.equal(session.body.board, null);

  const wrong = await post('/api/guess', { sessionId: session.body.sessionId, answer: 'wrong' });
  assert.equal(wrong.body.remainingAttempts, 1);
  const correct = await post('/api/guess', { sessionId: session.body.sessionId, answer: 'Head, over heels!' });
  assert.equal(correct.body.correct, true);
});

test('records anonymous metrics and protects the admin report', async () => {
  const visitorId = 'visitor_test_12345';
  await post('/api/metrics', { type: 'page_view', visitorId });
  await post('/api/metrics', { type: 'puzzle_started', visitorId, detail: 'guest' });
  await post('/api/metrics', { type: 'performance', visitorId, value: 420 });
  await post('/api/metrics', { type: 'engagement', visitorId, value: 15_000 });

  const denied = await post('/api/admin/report', { adminKey: 'wrong' });
  assert.equal(denied.status, 401);

  const allowed = await post('/api/admin/report', { adminKey: 'test-admin-secret' });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.totalVisits, 1);
  assert.equal(allowed.body.uniqueVisitors, 1);
  assert.equal(allowed.body.puzzleStarts, 1);
  assert.equal(allowed.body.averageLoadMs, 420);
  assert.equal(allowed.body.averageEngagementSeconds, 15);
});
