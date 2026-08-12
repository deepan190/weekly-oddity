'use strict';

const adminForm = document.querySelector('#admin-form');
const adminError = document.querySelector('#admin-error');
const report = document.querySelector('#report');
const metricCards = document.querySelector('#metric-cards');
const dailyRows = document.querySelector('#daily-rows');

const metricDefinitions = [
  ['totalVisits', 'Page visits'],
  ['uniqueVisitors', 'Unique visitors'],
  ['puzzleStarts', 'Puzzle starts'],
  ['startRate', 'Visit to start', '%'],
  ['wins', 'Wins'],
  ['winRate', 'Win rate', '%'],
  ['shares', 'Share actions'],
  ['averageLoadMs', 'Average load', ' ms'],
  ['averageEngagementSeconds', 'Average engaged time', ' sec']
];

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
  report.hidden = false;
}

adminForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  adminError.textContent = '';
  const button = adminForm.querySelector('button');
  button.disabled = true;
  button.textContent = 'Loading...';
  try {
    const response = await fetch('/api/admin/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminKey: adminForm.adminKey.value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load report.');
    renderReport(data);
    adminForm.adminKey.value = '';
  } catch (error) {
    adminError.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = 'Load report';
  }
});
