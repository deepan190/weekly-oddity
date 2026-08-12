'use strict';

const adminForm = document.querySelector('#admin-form');
const adminError = document.querySelector('#admin-error');
const adminApp = document.querySelector('#admin-app');
const metricCards = document.querySelector('#metric-cards');
const dailyRows = document.querySelector('#daily-rows');
const challengeForm = document.querySelector('#challenge-form');
const challengePicker = document.querySelector('#challenge-picker');
const selectionForm = document.querySelector('#selection-form');
const winnerAdminForm = document.querySelector('#winner-admin-form');
let adminKey = '';
let platformState = { challenges: [] };

const metricDefinitions = [
  ['totalVisits', 'Page visits'], ['uniqueVisitors', 'Unique visitors'], ['puzzleStarts', 'Challenge starts'],
  ['startRate', 'Visit to start', '%'], ['wins', 'Wins'], ['winRate', 'Win rate', '%'],
  ['shares', 'Share actions'], ['averageLoadMs', 'Average load', ' ms'],
  ['averageEngagementSeconds', 'Average engaged time', ' sec']
];

async function post(route, payload = {}) {
  const response = await fetch(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adminKey, ...payload })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function optionFor(challenge) {
  const option = document.createElement('option');
  option.value = challenge.id;
  option.textContent = `${challenge.title} (${challenge.type === 'symbol-grid' ? 'symbol' : 'phrase'})`;
  return option;
}

function renderSelectors() {
  const challenges = platformState.challenges;
  const liveSelect = document.querySelector('#live-challenge');
  const nextSelect = document.querySelector('#next-challenge');
  const winnerSelect = document.querySelector('#winner-challenge');
  const nextEmpty = document.createElement('option');
  nextEmpty.value = '';
  nextEmpty.textContent = 'Not selected';
  [liveSelect, challengePicker, winnerSelect].forEach((select) => select.replaceChildren(...challenges.map(optionFor)));
  nextSelect.replaceChildren(nextEmpty, ...challenges.map(optionFor));
  liveSelect.value = platformState.liveChallengeId || '';
  nextSelect.value = platformState.nextChallengeId || '';
  if (!challengePicker.value && challenges[0]) challengePicker.value = challenges[0].id;
  fillChallengeForm(challenges.find((item) => item.id === challengePicker.value));
  renderWinnerList();
}

function fillChallengeForm(challenge = null) {
  challengeForm.reset();
  const values = challenge || { id: '', title: '', type: 'symbol-grid', status: 'draft', attempts: 3, targetSymbol: 'o' };
  for (const [key, value] of Object.entries(values)) {
    if (challengeForm.elements[key] && !Array.isArray(value)) challengeForm.elements[key].value = value ?? '';
  }
  updateTypeFields();
}

function updateTypeFields() {
  const phrase = challengeForm.type.value === 'visual-phrase';
  document.querySelector('#symbol-field').hidden = phrase;
  document.querySelector('#visual-field').hidden = !phrase;
  document.querySelector('#answer-field').hidden = !phrase;
  challengeForm.answer.required = phrase;
  challengeForm.targetSymbol.required = !phrase;
}

function renderWinnerList() {
  const challenge = platformState.challenges.find((item) => item.id === winnerAdminForm.challengeId.value);
  const list = document.querySelector('#admin-winner-list');
  const winners = challenge?.winners || [];
  if (!winners.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-winners';
    empty.textContent = 'No published winners for this challenge.';
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...winners.map((winner) => {
    const row = document.createElement('div');
    row.className = 'winner-row';
    const text = document.createElement('strong');
    text.textContent = `${winner.name} — ${winner.result}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      platformState = await post('/api/admin/winners', { action: 'remove', challengeId: challenge.id, winnerId: winner.id });
      renderSelectors();
      winnerAdminForm.challengeId.value = challenge.id;
      renderWinnerList();
    });
    row.append(text, remove);
    return row;
  }));
}

function renderReport(data) {
  metricCards.replaceChildren(...metricDefinitions.map(([key, label, suffix = '']) => {
    const card = document.createElement('article');
    card.className = 'metric-card';
    const value = document.createElement('strong');
    value.textContent = `${data[key]}${suffix}`;
    const caption = document.createElement('span');
    caption.textContent = label;
    card.append(value, caption);
    return card;
  }));
  dailyRows.replaceChildren(...data.daily.map((day) => {
    const row = document.createElement('tr');
    [day.date, day.visits, day.starts, day.wins, day.shares].forEach((value) => {
      const cell = document.createElement('td');
      cell.textContent = String(value);
      row.appendChild(cell);
    });
    return row;
  }));
  document.querySelector('#generated-at').textContent = `Generated ${new Date(data.generatedAt).toLocaleString()}`;
}

adminForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  adminError.textContent = '';
  adminKey = adminForm.adminKey.value;
  const button = adminForm.querySelector('button');
  button.disabled = true;
  try {
    const [state, report] = await Promise.all([post('/api/admin/state'), post('/api/admin/report')]);
    platformState = state;
    renderSelectors();
    renderReport(report);
    adminApp.hidden = false;
    adminForm.adminKey.value = '';
  } catch (error) {
    adminError.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

challengePicker.addEventListener('change', () => {
  fillChallengeForm(platformState.challenges.find((item) => item.id === challengePicker.value));
});
challengeForm.type.addEventListener('change', updateTypeFields);
document.querySelector('#new-challenge').addEventListener('click', () => fillChallengeForm());

challengeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const challenge = Object.fromEntries(new FormData(challengeForm));
  challenge.attempts = Number(challenge.attempts);
  try {
    const result = await post('/api/admin/challenges', { challenge });
    platformState = result.state;
    renderSelectors();
    challengePicker.value = result.challenge.id;
    fillChallengeForm(result.challenge);
    document.querySelector('#challenge-status').textContent = 'Challenge saved.';
  } catch (error) {
    document.querySelector('#challenge-status').textContent = error.message;
  }
});

selectionForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    platformState = await post('/api/admin/selection', {
      liveChallengeId: selectionForm.liveChallengeId.value,
      nextChallengeId: selectionForm.nextChallengeId.value
    });
    renderSelectors();
    document.querySelector('#selection-status').textContent = 'Schedule published. The homepage is now updated.';
  } catch (error) {
    document.querySelector('#selection-status').textContent = error.message;
  }
});

winnerAdminForm.challengeId.addEventListener('change', renderWinnerList);
winnerAdminForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const challengeId = winnerAdminForm.challengeId.value;
  try {
    platformState = await post('/api/admin/winners', {
      action: 'add', challengeId, winner: { name: winnerAdminForm.name.value, result: winnerAdminForm.result.value }
    });
    renderSelectors();
    winnerAdminForm.challengeId.value = challengeId;
    winnerAdminForm.name.value = '';
    winnerAdminForm.result.value = '';
    renderWinnerList();
  } catch (error) {
    adminError.textContent = error.message;
  }
});
