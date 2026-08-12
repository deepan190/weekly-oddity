'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_CHALLENGE = {
  id: 'odd-one-out-1',
  title: 'Odd One Out — Puzzle 1',
  type: 'symbol-grid',
  status: 'live',
  description: 'One lowercase “o” is hiding among 9,999 symbols.',
  instructions: 'Find the one exact lowercase o hidden in the 100 × 100 grid.',
  attempts: 3,
  targetSymbol: 'o',
  visualClue: '',
  answer: '',
  publicHint: 'Look closely. Click carefully.',
  winners: [],
  createdAt: new Date().toISOString()
};

function clean(value, length = 500) {
  return String(value ?? '').trim().replace(/[\r\0]/g, '').slice(0, length);
}

function createDefaultStore() {
  return {
    liveChallengeId: DEFAULT_CHALLENGE.id,
    nextChallengeId: '',
    challenges: [{ ...DEFAULT_CHALLENGE }]
  };
}

function normalizeWinner(winner) {
  return {
    id: clean(winner.id, 80) || crypto.randomUUID(),
    name: clean(winner.name, 80),
    result: clean(winner.result, 80) || 'Winner'
  };
}

function normalizeChallenge(input, existing = {}) {
  const type = input.type === 'visual-phrase' ? 'visual-phrase' : 'symbol-grid';
  return {
    id: clean(input.id, 80) || existing.id || crypto.randomUUID(),
    title: clean(input.title, 120),
    type,
    status: ['draft', 'scheduled', 'live', 'archived'].includes(input.status) ? input.status : (existing.status || 'draft'),
    description: clean(input.description, 500),
    instructions: clean(input.instructions, 500),
    attempts: Math.max(1, Math.min(10, Number(input.attempts) || 3)),
    targetSymbol: type === 'symbol-grid' ? (clean(input.targetSymbol, 1) || 'o') : '',
    visualClue: type === 'visual-phrase' ? clean(input.visualClue, 2_000) : '',
    answer: type === 'visual-phrase' ? clean(input.answer, 200) : '',
    publicHint: clean(input.publicHint, 500),
    winners: Array.isArray(input.winners) ? input.winners.map(normalizeWinner).filter((winner) => winner.name) : (existing.winners || []),
    createdAt: existing.createdAt || clean(input.createdAt, 40) || new Date().toISOString()
  };
}

function publicChallenge(challenge) {
  if (!challenge) return null;
  const { answer, ...safe } = challenge;
  return safe;
}

function createChallengeStore(filePath) {
  let writeQueue = Promise.resolve();

  async function read() {
    try {
      const parsed = JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
      if (!Array.isArray(parsed.challenges)) throw new Error('Invalid challenge store.');
      return parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const initial = createDefaultStore();
      await write(initial);
      return initial;
    }
  }

  async function write(store) {
    writeQueue = writeQueue.then(async () => {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      await fs.promises.writeFile(filePath, JSON.stringify(store, null, 2) + '\n', 'utf8');
    });
    await writeQueue;
    return store;
  }

  async function getPublicState() {
    const store = await read();
    const live = store.challenges.find((item) => item.id === store.liveChallengeId) || null;
    const next = store.challenges.find((item) => item.id === store.nextChallengeId) || null;
    const previous = [...store.challenges]
      .filter((item) => item.status === 'archived' && item.id !== store.liveChallengeId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
    return {
      liveChallenge: publicChallenge(live),
      previousChallenge: previous ? publicChallenge(previous) : null,
      nextChallenge: next ? { id: next.id, title: next.title, hint: next.publicHint } : null
    };
  }

  async function getLiveChallenge() {
    const store = await read();
    return store.challenges.find((item) => item.id === store.liveChallengeId) || null;
  }

  async function saveChallenge(input) {
    const store = await read();
    const index = store.challenges.findIndex((item) => item.id === input.id);
    const existing = index >= 0 ? store.challenges[index] : {};
    const challenge = normalizeChallenge(input, existing);
    if (!challenge.title) throw new Error('Challenge title is required.');
    if (challenge.type === 'visual-phrase' && !challenge.answer) throw new Error('The answer phrase is required.');
    if (challenge.status === 'live' && store.liveChallengeId !== challenge.id) challenge.status = 'draft';
    if (index >= 0) store.challenges[index] = challenge;
    else store.challenges.push(challenge);
    await write(store);
    return challenge;
  }

  async function setSelection(liveChallengeId, nextChallengeId) {
    const store = await read();
    const live = store.challenges.find((item) => item.id === liveChallengeId);
    if (!live) throw new Error('Select a valid live challenge.');
    if (nextChallengeId && nextChallengeId === liveChallengeId) throw new Error('Live and next must be different challenges.');
    if (nextChallengeId && !store.challenges.some((item) => item.id === nextChallengeId)) {
      throw new Error('Select a valid next challenge.');
    }
    store.challenges.forEach((item) => {
      if (item.id === liveChallengeId) item.status = 'live';
      else if (item.id === nextChallengeId) item.status = 'scheduled';
      else if (item.status === 'live') item.status = 'archived';
      else if (item.status === 'scheduled') item.status = 'draft';
    });
    store.liveChallengeId = liveChallengeId;
    store.nextChallengeId = nextChallengeId || '';
    await write(store);
    return store;
  }

  async function addWinner(challengeId, winner) {
    const store = await read();
    const challenge = store.challenges.find((item) => item.id === challengeId);
    if (!challenge) throw new Error('Challenge not found.');
    const normalized = normalizeWinner(winner);
    if (!normalized.name) throw new Error('Winner name is required.');
    challenge.winners = [...(challenge.winners || []), normalized];
    await write(store);
    return challenge;
  }

  async function removeWinner(challengeId, winnerId) {
    const store = await read();
    const challenge = store.challenges.find((item) => item.id === challengeId);
    if (!challenge) throw new Error('Challenge not found.');
    challenge.winners = (challenge.winners || []).filter((winner) => winner.id !== winnerId);
    await write(store);
    return challenge;
  }

  return { read, getPublicState, getLiveChallenge, saveChallenge, setSelection, addWinner, removeWinner };
}

module.exports = { createChallengeStore, publicChallenge };
