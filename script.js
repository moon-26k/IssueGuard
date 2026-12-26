'use strict';

const $ = selector => document.querySelector(selector);
const categories = [
  { tab: 'Open Issues', label: 'Open Issue', query: 'is:issue is:open', icon: 'issue' },
  { tab: 'Closed Issues', label: 'Closed Issue', query: 'is:issue is:closed', icon: 'check' },
  { tab: 'Open PRs', label: 'Open PR', query: 'is:pr is:open', icon: 'pull' }
];
const threshold = 60;
const pageSize = 8;
const common = new Set('a an the and or of to for in on at with is are be when this it not does do'.split(' '));
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
const form = $('form');
const repoInput = $('#repository');
const draftInput = $('#draft');
const statusLine = $('#status');
const newIssue = $('#new-issue');
const items = $('#items');
const filters = $('#filters');
const more = $('#more');

function keywords(text) {
  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}_]+/gu))];
  const meaningful = words.filter(word => !common.has(word));
  return meaningful.length ? meaningful : words;
}

function score(title, terms) {
  const words = new Set(keywords(title));
  return Math.round(100 * terms.filter(term => words.has(term)).length / terms.length);
}

async function search(repo, terms, category, signal) {
  // GitHub permits up to five Boolean operators per search.
  const phrase = terms.slice(0, 6).map(word => '"' + word + '"').join(' OR ');
  const q = `repo:${repo} ${category.query} in:title ${phrase}`;
  const params = new URLSearchParams({ q, per_page: 100 });
  const response = await fetch('https://api.github.com/search/issues?' + params, { signal });
  if ([403, 429].includes(response.status)) {
    throw Error('GitHub limited your requests. Wait a few minutes and try again.');
  }
if ([404, 422].includes(response.status)) {
    throw Error('GitHub couldn’t search this repository. Check its spelling and make sure it’s public.');
  }
  if (!response.ok) throw Error('GitHub is unavailable. Please try again shortly.');
  const data = await response.json();
  if (data.incomplete_results || !Array.isArray(data.items)) {
    throw Error('GitHub returned incomplete results. Please try again with more specific keywords.');
  }
  return data.items.map(item => ({ item, category, match: score(item.title, terms) }));
}

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function icon(name, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}

function resultRow({ item, category, match }) {
  const row = document.createElement('li');
  const link = element('a', item.title, 'title');
  link.href = item.html_url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.append(icon('external'));
  const badge = element('span', match + '% match', match >= threshold ? 'score strong' : 'score');
  const meta = element('div', '', 'meta');
  const type = element('span', category.label, 'type');
  type.prepend(icon(category.icon));
  const date = element('time', dateFormat.format(new Date(item.created_at)));
  date.dateTime = item.created_at;
  meta.append(element('span', '#' + item.number), element('span', '@' + (item.user?.login || 'ghost')), date);
  row.append(link, badge, type, meta);
  return row;
}

// Keep the complete search separate from the filtered view and its visible page.
const titleFilter = $('#filter-title');
const authorFilter = $('#filter-author');
const scoreFilter = $('#filter-score');
const csvButton = $('#export-csv');
const jsonButton = $('#export-json');
const tabs = [null, ...categories];
let allRows = [];
let filteredRows = [];
let activeCategory = null;

function addPage() {
  const start = items.childElementCount;
  const page = filteredRows.slice(start, start + pageSize).map(resultRow);
  items.append(...page);
  more.hidden = items.childElementCount >= filteredRows.length;
  if (start) page[0]?.querySelector('a').focus({ preventScroll: true });
}

function updateMatches() {
  const text = titleFilter.value.trim().toLowerCase();
  const author = authorFilter.value.trim().toLowerCase().replace(/^@/, '');
  const minimum = scoreFilter.valueAsNumber || 0;
  const matches = allRows.filter(({ item, match }) => {
    const titleMatches = item.title.toLowerCase().includes(text) || '#' + item.number === text
      || String(item.number) === text;
    const username = item.user?.login || 'ghost';
    return titleMatches && username.toLowerCase().includes(author) && match >= minimum;
  });

  tabs.forEach((category, index) => {
    const tab = filters.children[index];
    const subset = category ? matches.filter(row => row.category === category) : matches;
    tab.querySelector('.count').textContent = subset.length;
    tab.setAttribute('aria-pressed', activeCategory === category);
    if (activeCategory === category) filteredRows = subset;
  });

  const count = filteredRows.length;
  $('#result-count').textContent = count === 1 ? '1 result' : count + ' results';
  $('#clear-filters').hidden = !(activeCategory || titleFilter.value || authorFilter.value || scoreFilter.value);
  csvButton.disabled = jsonButton.disabled = !count;
  items.replaceChildren();
  if (count) {
    addPage();
  } else {
    more.hidden = true;
    const message = text || author || minimum ? 'No results match these filters.' : 'No matches in this category.';
    items.append(element('li', message, 'no-items'));
  }
}

function renderMatches(rows) {
  allRows = rows;
  filters.replaceChildren();
  for (const category of tabs) {
    const button = element('button', category?.tab || 'All');
    button.type = 'button';
    button.append(element('span', '', 'count'));
    button.onclick = () => {
      activeCategory = category;
      updateMatches();
    };
    filters.append(button);
  }
  updateMatches();
}

function resetFilters() {
  titleFilter.value = authorFilter.value = scoreFilter.value = '';
  activeCategory = null;
}

more.onclick = addPage;
$('.refine').oninput = () => {
  if (scoreFilter.value) {
    scoreFilter.value = Math.max(0, Math.min(100, Math.round(scoreFilter.valueAsNumber)));
  }
  updateMatches();
};
$('#clear-filters').onclick = () => {
  resetFilters();
  updateMatches();
  titleFilter.focus();
};

// Export all filtered rows in ranking order, including pages not yet displayed.
function csvCell(value) {
  const text = String(value);
  // Keep spreadsheet apps from treating user-supplied titles as formulas.
  const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function exportResults(format) {
  if (!filteredRows.length) return;
  const repo = repoInput.value.trim();
  const records = filteredRows.map(({ item, category, match }) => ({
    repository: repo,
    number: item.number,
    title: item.title,
    type: category.label,
    match_percent: match,
    author: item.user?.login || 'ghost',
    created_at: item.created_at,
    url: item.html_url
  }));
  const csv = format === 'csv';
  const content = csv
    ? '\uFEFF' + [Object.keys(records[0]), ...records.map(Object.values)]
        .map(row => row.map(csvCell).join(',')).join('\r\n')
    : JSON.stringify(records, null, 2);
  const file = new Blob([content], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'issueguard-' + repo.replace('/', '-') + '.' + format;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

csvButton.onclick = () => exportResults('csv');
jsonButton.onclick = () => exportResults('json');

function showResults(rows, repo, draft) {
  const strong = rows.filter(row => row.match >= threshold).length;
  const verdict = document.createElement('div');
  if (strong) {
    const summary = strong === 1 ? '1 title matches' : strong + ' titles match';
    verdict.append(
      element('h3', 'Hold on! Possible duplicates found.'),
      element('p', `${summary} at least ${threshold}% of your keywords. Review before posting.`)
    );
  } else {
    verdict.append(
      element('h3', 'Safe to post! No obvious duplicates found.'),
      element('p', rows.length
        ? `The closest title shares ${rows[0].match}% of your keywords. Review related titles below.`
        : 'Checked open issues, closed issues, and open pull requests.')
    );
    newIssue.href = `https://github.com/${repo}/issues/new?` + new URLSearchParams({ title: draft });
    newIssue.hidden = false;
  }
  if (rows.length) {
    renderMatches(rows);
    $('#matches').hidden = false;
  }
  statusLine.replaceChildren(icon(strong ? 'alert' : 'check', 24), verdict);
}

function clearResults() {
  $('#empty').hidden = false;
  $('#reset').hidden = true;
  $('#matches').hidden = true;
  newIssue.hidden = true;
  newIssue.removeAttribute('href');
  statusLine.className = '';
  statusLine.replaceChildren();
  items.replaceChildren();
  filters.replaceChildren();
  allRows = [];
  filteredRows = [];
  more.hidden = true;
  csvButton.disabled = jsonButton.disabled = true;
  resetFilters();
}

function fieldError(input, message) {
  const error = document.getElementById(input.getAttribute('aria-describedby'));
  error.textContent = message;
  error.hidden = !message;
  input.setAttribute('aria-invalid', Boolean(message));
}

function validate(repo, terms) {
  let repoMessage = '';
  let titleMessage = '';
  if (!repo) repoMessage = 'Enter a public GitHub repository.';
  else if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/(?!\.{1,2}$)[\w.-]{1,100}$/i.test(repo)) {
    repoMessage = 'Use owner/repo format, such as microsoft/vscode.';
  }
  if (!terms.length) titleMessage = 'Enter an issue title or a few keywords.';
  else if (terms.slice(0, 6).join(' ').length > 210) titleMessage = 'Try a shorter title or fewer keywords.';
  fieldError(repoInput, repoMessage);
  fieldError(draftInput, titleMessage);
  if (repoMessage || titleMessage) {
    (repoMessage ? repoInput : draftInput).focus();
    return false;
  }
  return true;
}

function setLoading(busy) {
  for (const control of form.elements) control.disabled = busy;
  $('#history').disabled = busy;
  form.setAttribute('aria-busy', busy);
  $('#submit span').textContent = busy ? 'Checking GitHub…' : 'Check for Duplicates';
  $('#empty').hidden = true;
  $('#reset').hidden = busy;
  if (busy) statusLine.textContent = 'Searching open issues, closed issues, and open pull requests…';
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const repo = repoInput.value.trim();
  const draft = draftInput.value.trim();
  const terms = keywords(draft);
  clearResults();
  if (!validate(repo, terms)) return;

  setLoading(true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    // Only give a verdict after all three searches have completed successfully.
    const groups = await Promise.all(categories.map(category => search(repo, terms, category, controller.signal)));
    const rows = groups.flat().filter(row => row.match > 0).sort((a, b) => b.match - a.match);
    showResults(rows, repo, draft);
    rememberSearch(repo, draft);
  } catch (error) {
    controller.abort();
    clearResults();
    statusLine.className = 'error';
    const message = error.name === 'AbortError' ? 'GitHub took too long. Please try again.'
      : error instanceof TypeError ? 'Couldn’t reach GitHub. Check your connection and try again.'
      : error.message;
    statusLine.replaceChildren(icon('alert', 24), element('span', message));
  } finally {
    clearTimeout(timer);
    setLoading(false);
  }
  if (statusLine.getBoundingClientRect().bottom + 80 > window.innerHeight) {
    $('#results').scrollIntoView({ block: 'start' });
  }
});

form.addEventListener('input', event => {
  fieldError(event.target, '');
  clearResults();
});
function fillForm(repo, title) {
  clearResults();
  fieldError(repoInput, '');
  fieldError(draftInput, '');
  repoInput.value = repo;
  draftInput.value = title;
  (title ? draftInput : repoInput).focus();
}
$('#example').onclick = () => fillForm('microsoft/vscode', 'Dark mode support');
$('#reset').onclick = () => fillForm('', '');
$('#help').onclick = () => $('#help-dialog').showModal();
$('#close').onclick = () => $('#help-dialog').close();

// Save successful queries only. Replaying a search always fetches fresh data.
const historyKey = 'issueguard.searches.v1';
const historyLimit = 10;
const historyDialog = $('#history-dialog');
const historyList = $('#history-list');
let temporaryHistory = false;
let searches = readSearches();

function readSearches() {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey) || '[]');
    return Array.isArray(data) ? data.filter(entry =>
      typeof entry?.repo === 'string' && typeof entry?.draft === 'string'
    ).slice(0, historyLimit) : [];
  } catch {
    return [];
  }
}

function saveSearches(entries) {
  searches = entries;
  try {
    if (entries.length) localStorage.setItem(historyKey, JSON.stringify(entries));
    else localStorage.removeItem(historyKey);
    temporaryHistory = false;
  } catch {
    // Private browsing or a full storage quota should never block results.
    temporaryHistory = true;
  }
}

function rememberSearch(repo, draft) {
  const otherSearches = searches.filter(entry =>
    entry.repo.toLowerCase() !== repo.toLowerCase() || entry.draft.toLowerCase() !== draft.toLowerCase()
  );
  saveSearches([{ repo, draft }, ...otherSearches].slice(0, historyLimit));
}

function renderHistory() {
  historyList.replaceChildren();
  $('#clear-history').hidden = !searches.length;
  const note = temporaryHistory ? 'History is available only in this tab.' : 'Saved in this browser.';
  $('#history-note').textContent = searches.length
    ? note + ' Select a search to run it again.'
    : 'No recent searches. Completed checks will appear here.';

  searches.forEach(({ repo, draft }, index) => {
    const entry = element('div', '', 'history-entry');
    const run = element('button', '', 'run-search');
    run.append(element('span', repo), element('span', draft));
    run.title = repo + ' — ' + draft;
    run.onclick = () => {
      historyDialog.close();
      fillForm(repo, draft);
      form.requestSubmit();
    };
    const remove = element('button', '', 'remove-search');
    remove.setAttribute('aria-label', 'Remove ' + draft + ' from history for ' + repo);
    remove.append(icon('cross', 18));
    remove.onclick = () => {
      saveSearches(searches.filter((_, i) => i !== index));
      renderHistory();
      const next = historyList.children[index] || historyList.lastElementChild;
      (next?.querySelector('.remove-search') || $('#close-history')).focus();
    };
    entry.append(run, remove);
    historyList.append(entry);
  });
}

$('#history').onclick = () => {
  renderHistory();
  historyDialog.showModal();
};
$('#close-history').onclick = () => historyDialog.close();
$('#clear-history').onclick = () => {
  saveSearches([]);
  renderHistory();
  $('#close-history').focus();
};
window.addEventListener('storage', event => {
  if (event.key === historyKey || event.key === null) {
    searches = readSearches();
    if (historyDialog.open) renderHistory();
  }
});