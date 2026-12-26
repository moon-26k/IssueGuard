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


function makeFilters(rows) {
  filters.replaceChildren();
  for (const category of [null, ...categories]) {
    const subset = category ? rows.filter(row => row.category === category) : rows;
    const button = element('button', category?.tab || 'All');
    button.append(element('span', subset.length, 'count'));
    button.setAttribute('aria-pressed', category === null);
    button.onclick = () => {
      for (const tab of filters.children) tab.setAttribute('aria-pressed', tab === button);
      showCategory(subset);
    };
    filters.append(button);
  }
  showCategory(rows);
}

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
    makeFilters(rows);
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
  more.onclick = null;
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
$('#help').onclick = () => $('dialog').showModal();
$('#close').onclick = () => $('dialog').close();