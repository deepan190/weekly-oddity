'use strict';

const welcomeView = document.querySelector('#welcome-view');
const puzzleView = document.querySelector('#puzzle-view');
const nameForm = document.querySelector('#name-form');
const nameInput = document.querySelector('#name');
const nameError = document.querySelector('#name-error');
const identityPanel = document.querySelector('#identity-panel');
const authStatus = document.querySelector('#auth-status');
const guestDivider = document.querySelector('#guest-divider');
const grid = document.querySelector('#grid');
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
let remainingAttempts = 3;
let puzzleFinished = false;
let requestPending = false;
let requireGoogleAuth = false;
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

async function api(path, payload, extraHeaders = {}) {
  const response = await fetch(path, {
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
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true
  }).catch(() => {});
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function updateAttempts(value) {
  remainingAttempts = value;
  attemptCount.textContent = String(value);
  attemptDots.forEach((dot, index) => dot.classList.toggle('used', index >= value));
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

function renderHubContent(content) {
  document.querySelector('#previous-challenge').textContent = content.previousChallenge || 'Previous challenge';
  const list = document.querySelector('#previous-winners');
  const winners = Array.isArray(content.previousWinners) ? content.previousWinners : [];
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
  document.querySelector('#next-title').textContent = content.nextWeek?.title || 'Coming next week';
  document.querySelector('#next-hint').textContent = content.nextWeek?.hint || 'The next clue drops soon.';
}

function loadGoogleIdentity(clientId) {
  identityPanel.hidden = false;
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onload = () => {
    google.accounts.id.initialize({
      client_id: clientId,
      callback: handleGoogleCredential,
      context: 'signin'
    });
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
    await startPuzzle();
  } catch (error) {
    authStatus.textContent = error.message;
  }
}

async function initialize() {
  try {
    const response = await fetch('/api/bootstrap', { cache: 'no-store' });
    const data = await response.json();
    renderHubContent(data.content || {});
    requireGoogleAuth = Boolean(data.requireGoogleAuth);
    if (data.googleClientId) {
      loadGoogleIdentity(data.googleClientId);
      if (requireGoogleAuth) {
        guestDivider.hidden = true;
        nameForm.hidden = true;
      }
    } else if (requireGoogleAuth) {
      identityPanel.hidden = false;
      nameForm.hidden = true;
      authStatus.textContent = 'Sign-in configuration is temporarily unavailable.';
    }
  } catch {
    renderHubContent({});
  }
  track('page_view');
}

async function startPuzzle() {
  const submitButton = nameForm.querySelector('button');
  playerName = playerName || nameInput.value.trim();
  nameError.textContent = '';
  submitButton.disabled = true;
  submitButton.textContent = 'Building 10,000 cells...';

  try {
    const data = await api('/api/sessions', { name: playerName, authToken });
    sessionId = data.sessionId;
    signedInEmail = data.signedInEmail || signedInEmail;
    renderBoard(data.board);
    updateAttempts(data.attempts);
    welcomeView.classList.remove('is-active');
    puzzleView.classList.add('is-active');
    document.title = 'Odd One Out — Puzzle 1';
    window.scrollTo(0, 0);
    track('puzzle_started', null, authToken ? 'google' : 'guest');
  } catch (error) {
    nameError.textContent = error.message;
    authStatus.textContent = error.message;
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = 'Enter puzzle <span aria-hidden="true">→</span>';
  }
}

nameForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  playerName = nameInput.value.trim();
  await startPuzzle();
});

grid.addEventListener('click', async (event) => {
  const cell = event.target.closest('.cell');
  if (!cell || puzzleFinished || requestPending) return;
  requestPending = true;

  try {
    const data = await api('/api/guess', { sessionId, index: Number(cell.dataset.index) });
    updateAttempts(data.remainingAttempts);

    if (data.correct) {
      puzzleFinished = true;
      track('puzzle_won', data.elapsedMs);
      cell.style.background = 'var(--acid)';
      cell.style.transform = 'scale(2.3)';
      document.querySelector('#winner-name').textContent = playerName;
      document.querySelector('#winning-time').textContent = `${(data.elapsedMs / 1000).toFixed(3)} seconds`;
      if (signedInEmail) winnerForm.email.value = signedInEmail;
      modal.hidden = false;
      setTimeout(() => (signedInEmail ? document.querySelector('#phone') : document.querySelector('#email')).focus(), 50);
    } else if (data.gameOver) {
      puzzleFinished = true;
      track('puzzle_lost');
      winResult.hidden = true;
      lostResult.hidden = false;
      modal.hidden = false;
    } else {
      cell.disabled = true;
      cell.style.background = 'rgba(255,107,80,.5)';
      showToast(`Not this one — ${data.remainingAttempts} click${data.remainingAttempts === 1 ? '' : 's'} left.`);
    }
  } catch (error) {
    showToast(error.message);
  } finally {
    requestPending = false;
  }
});

winnerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = winnerForm.querySelector('button');
  winnerError.textContent = '';
  button.disabled = true;
  button.textContent = 'Saving...';

  try {
    await api('/api/winners', { sessionId, email: winnerForm.email.value, phone: winnerForm.phone.value });
    winResult.hidden = true;
    savedResult.hidden = false;
  } catch (error) {
    winnerError.textContent = error.message;
  } finally {
    button.disabled = false;
    button.innerHTML = 'Submit my entry <span aria-hidden="true">→</span>';
  }
});

document.querySelectorAll('.share-trigger').forEach((button) => {
  button.addEventListener('click', async () => {
    const shareData = {
      title: 'The Weekly Oddity',
      text: 'I found this week’s brain-bending challenge. Think you can beat it in three clicks?',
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
