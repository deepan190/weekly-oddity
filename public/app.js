'use strict';

const welcomeView = document.querySelector('#welcome-view');
const puzzleView = document.querySelector('#puzzle-view');
const nameForm = document.querySelector('#name-form');
const nameInput = document.querySelector('#name');
const nameError = document.querySelector('#name-error');
const identityPanel = document.querySelector('#identity-panel');
const authStatus = document.querySelector('#auth-status');
const guestDivider = document.querySelector('#guest-divider');
const guestButton = document.querySelector('#guest-button');
const grid = document.querySelector('#grid');
const boardShell = document.querySelector('#board-shell');
const phraseShell = document.querySelector('#phrase-shell');
const phraseForm = document.querySelector('#phrase-form');
const phraseError = document.querySelector('#phrase-error');
const attemptCount = document.querySelector('#attempt-count');
const attemptDots = [...document.querySelectorAll('#attempt-dots i')];
const toast = document.querySelector('#toast');
const modal = document.querySelector('#result-modal');
const winResult = document.querySelector('#win-result');
const savedResult = document.querySelector('#saved-result');
const lostResult = document.querySelector('#lost-result');
const winnerForm = document.querySelector('#winner-form');
const winnerError = document.querySelector('#winner-error');

let sessionId = '';
let authToken = '';
let playerName = '';
let signedInEmail = '';
let currentChallenge = null;
let remainingAttempts = 3;
let puzzleFinished = false;
let requestPending = false;
let toastTimer;
const viewStartedAt = performance.now();
const visitorId = getVisitorId();

function getVisitorId() {
  const storageKey = 'weekly-oddity-visitor';
  try {
    let id = localStorage.getItem(storageKey);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(storageKey, id);
    }
    return id;
  } catch {
    return `visitor_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  }
}

async function api(route, payload, extraHeaders = {}) {
  const response = await fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function track(type, value = null, detail = '', useBeacon = false) {
  const payload = JSON.stringify({ type, value, detail, visitorId });
  if (useBeacon && navigator.sendBeacon) {
    navigator.sendBeacon('/api/metrics', new Blob([payload], { type: 'application/json' }));
    return;
  }
  fetch('/api/metrics', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true
  }).catch(() => {});
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function updateAttempts(value, total = currentChallenge?.attempts || 3) {
  remainingAttempts = value;
  attemptCount.textContent = String(value);
  const dots = document.querySelector('#attempt-dots');
  if (attemptDots.length !== total) {
    dots.replaceChildren(...Array.from({ length: total }, () => document.createElement('i')));
  }
  [...dots.children].forEach((dot, index) => dot.classList.toggle('used', index >= value));
}

function renderBoard(symbols) {
  const fragment = document.createDocumentFragment();
  symbols.forEach((symbol, index) => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cell';
    cell.dataset.index = String(index);
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('aria-label', `Grid cell ${index + 1}`);
    cell.textContent = symbol;
    fragment.appendChild(cell);
  });
  grid.replaceChildren(fragment);
}

function renderPlatform(platform) {
  currentChallenge = platform.liveChallenge;
  const intro = document.querySelector('#challenge-intro');
  intro.textContent = currentChallenge
    ? `${currentChallenge.description} You get ${currentChallenge.attempts} attempts.`
    : 'The next challenge is being prepared.';

  const previous = platform.previousChallenge;
  document.querySelector('#previous-challenge').textContent = previous?.title || 'No completed challenge yet';
  const list = document.querySelector('#previous-winners');
  const winners = previous?.winners || [];
  if (!winners.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-winners';
    empty.textContent = 'The first names enter the hall of fame this Friday. Could yours be one of them?';
    list.replaceChildren(empty);
  } else {
    list.replaceChildren(...winners.map((winner) => {
      const row = document.createElement('div');
      row.className = 'winner-row';
      const name = document.createElement('strong');
      name.textContent = winner.name;
      const result = document.createElement('span');
      result.textContent = winner.result || 'Winner';
      row.append(name, result);
      return row;
    }));
  }
  document.querySelector('#next-title').textContent = platform.nextChallenge?.title || 'Coming next week';
  document.querySelector('#next-hint').textContent = platform.nextChallenge?.hint || 'The next clue is still classified.';
}

function loadGoogleIdentity(clientId) {
  identityPanel.hidden = false;
  nameForm.hidden = true;
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onload = () => {
    google.accounts.id.initialize({ client_id: clientId, callback: handleGoogleCredential, context: 'signin' });
    google.accounts.id.renderButton(document.querySelector('#google-button'), {
      theme: 'outline', size: 'large', shape: 'rectangular', text: 'continue_with', width: 300
    });
  };
  script.onerror = () => { authStatus.textContent = 'Google sign-in could not load. Please refresh and try again.'; };
  document.head.appendChild(script);
}

async function handleGoogleCredential(response) {
  authStatus.textContent = 'Verifying your account...';
  try {
    const data = await api('/api/auth/google', { credential: response.credential }, { 'X-Requested-With': 'XMLHttpRequest' });
    authToken = data.authToken;
    playerName = data.user.name;
    signedInEmail = data.user.email;
    nameInput.value = playerName;
    authStatus.textContent = `Signed in as ${data.user.name}. Loading the challenge...`;
    await startChallenge();
  } catch (error) {
    authStatus.textContent = error.message;
  }
}

async function initialize() {
  try {
    const response = await fetch('/api/bootstrap', { cache: 'no-store' });
    const data = await response.json();
    renderPlatform(data.platform || {});
    if (data.googleClientId) {
      loadGoogleIdentity(data.googleClientId);
      if (data.requireGoogleAuth) {
        guestDivider.hidden = true;
        guestButton.hidden = true;
      }
    } else {
      identityPanel.hidden = true;
      nameForm.hidden = false;
    }
  } catch {
    renderPlatform({});
  }
  track('page_view');
}

function renderChallenge(challenge, board) {
  currentChallenge = challenge;
  document.querySelector('#puzzle-title').innerHTML = '';
  const titleText = document.createTextNode(challenge.title + ' ');
  const type = document.createElement('span');
  type.textContent = challenge.type === 'symbol-grid' ? 'Symbol hunt' : 'Visual phrase';
  document.querySelector('#puzzle-title').append(titleText, type);
  document.querySelector('#challenge-instructions').textContent = challenge.instructions;
  document.title = challenge.title;
  updateAttempts(challenge.attempts, challenge.attempts);

  if (challenge.type === 'symbol-grid') {
    boardShell.hidden = false;
    phraseShell.hidden = true;
    renderBoard(board || []);
  } else {
    boardShell.hidden = true;
    phraseShell.hidden = false;
    const clue = document.querySelector('#visual-clue');
    if (/^https:\/\/[^\s]+$/i.test(challenge.visualClue)) {
      const image = document.createElement('img');
      image.src = challenge.visualClue;
      image.alt = 'Visual challenge clue';
      image.referrerPolicy = 'no-referrer';
      clue.replaceChildren(image);
    } else {
      clue.textContent = challenge.visualClue;
    }
    phraseForm.reset();
  }
}

async function startChallenge() {
  const submitButton = nameForm.querySelector('button');
  playerName = playerName || nameInput.value.trim();
  nameError.textContent = '';
  submitButton.disabled = true;
  submitButton.textContent = 'Loading challenge...';
  try {
    const data = await api('/api/sessions', { name: playerName, authToken });
    sessionId = data.sessionId;
    signedInEmail = data.signedInEmail || signedInEmail;
    renderChallenge(data.challenge, data.board);
    welcomeView.classList.remove('is-active');
    puzzleView.classList.add('is-active');
    window.scrollTo(0, 0);
    track('puzzle_started', null, `${authToken ? 'google' : 'guest'}:${data.challenge.type}`);
  } catch (error) {
    nameError.textContent = error.message;
    authStatus.textContent = error.message;
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = 'Enter challenge';
  }
}

function showResult(data, selectedCell = null) {
  updateAttempts(data.remainingAttempts);
  if (data.correct) {
    puzzleFinished = true;
    track('puzzle_won', data.elapsedMs, currentChallenge.id);
    if (selectedCell) selectedCell.style.background = 'var(--acid)';
    document.querySelector('#winner-name').textContent = playerName;
    document.querySelector('#winning-time').textContent = `${(data.elapsedMs / 1000).toFixed(3)} seconds`;
    if (signedInEmail) winnerForm.email.value = signedInEmail;
    modal.hidden = false;
    setTimeout(() => (signedInEmail ? document.querySelector('#phone') : document.querySelector('#email')).focus(), 50);
  } else if (data.gameOver) {
    puzzleFinished = true;
    track('puzzle_lost', null, currentChallenge.id);
    winResult.hidden = true;
    lostResult.hidden = false;
    modal.hidden = false;
  } else {
    if (selectedCell) {
      selectedCell.disabled = true;
      selectedCell.style.background = 'rgba(255,107,80,.5)';
    }
    showToast(`Not this one - ${data.remainingAttempts} attempt${data.remainingAttempts === 1 ? '' : 's'} left.`);
  }
}

guestButton.addEventListener('click', () => {
  nameForm.hidden = false;
  guestButton.hidden = true;
  guestDivider.hidden = true;
  nameInput.focus();
});

nameForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  playerName = nameInput.value.trim();
  await startChallenge();
});

grid.addEventListener('click', async (event) => {
  const cell = event.target.closest('.cell');
  if (!cell || puzzleFinished || requestPending) return;
  requestPending = true;
  try {
    showResult(await api('/api/guess', { sessionId, index: Number(cell.dataset.index) }), cell);
  } catch (error) {
    showToast(error.message);
  } finally {
    requestPending = false;
  }
});

phraseForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (puzzleFinished || requestPending) return;
  requestPending = true;
  phraseError.textContent = '';
  try {
    const data = await api('/api/guess', { sessionId, answer: phraseForm.answer.value });
    showResult(data);
    if (!data.correct && !data.gameOver) phraseForm.answer.select();
  } catch (error) {
    phraseError.textContent = error.message;
  } finally {
    requestPending = false;
  }
});

winnerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = winnerForm.querySelector('button');
  winnerError.textContent = '';
  button.disabled = true;
  try {
    await api('/api/winners', { sessionId, email: winnerForm.email.value, phone: winnerForm.phone.value });
    winResult.hidden = true;
    savedResult.hidden = false;
  } catch (error) {
    winnerError.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelectorAll('.share-trigger').forEach((button) => {
  button.addEventListener('click', async () => {
    const shareData = {
      title: currentChallenge?.title || 'The Weekly Oddity',
      text: 'Think you can beat this week\'s challenge?',
      url: window.location.origin
    };
    try {
      if (navigator.share) await navigator.share(shareData);
      else {
        await navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`);
        showToast('Challenge link copied. Send it to a worthy rival.');
      }
      track('share', null, navigator.share ? 'native' : 'clipboard');
    } catch (error) {
      if (error.name !== 'AbortError') showToast('Could not share this time.');
    }
  });
});

window.addEventListener('load', () => {
  setTimeout(() => {
    const navigation = performance.getEntriesByType('navigation')[0];
    if (navigation) track('performance', Math.round(navigation.loadEventEnd - navigation.startTime));
  }, 0);
});

window.addEventListener('pagehide', () => {
  track('engagement', Math.round(performance.now() - viewStartedAt), puzzleFinished ? 'finished' : 'open', true);
});

initialize();
