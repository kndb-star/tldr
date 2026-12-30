'use strict';

const PUBLIC_CONFIG = Object.freeze({
  // Public endpoint only, injected by the static build. Never put a secret here.
  dataApiUrl: '',
});

function authUrlFromDataApi(value) {
  try {
    const url = new URL(value);
    const labels = url.hostname.split('.');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || labels[1] !== 'apirest' || !url.hostname.endsWith('.neon.tech') || !url.pathname.replace(/\/$/, '').endsWith('/rest/v1')) throw new Error();
    labels[1] = 'neonauth';
    url.hostname = labels.join('.');
    url.pathname = url.pathname.replace(/\/$/, '').slice(0, -'/rest/v1'.length) + '/auth';
    return url.href.replace(/\/$/, '');
  } catch { throw new Error('The briefing is not configured. Add a public Neon Data API URL in the static build configuration.'); }
}

function createDataClient(config, fetcher = globalThis.fetch) {
  let cachedToken = null;
  function endpoints() {
    function endpoint(value, suffix) {
      try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.replace(/\/$/, '').endsWith(suffix)) throw new Error();
        return url.href.replace(/\/$/, '');
      } catch { throw new Error('The briefing is not configured. Add the public HTTPS Neon Auth and Data API URLs in app.js.'); }
    }
    return { auth: endpoint(config.authUrl || authUrlFromDataApi(config.dataApiUrl), '/auth'), data: endpoint(config.dataApiUrl, '/rest/v1') };
  }
  async function token(auth) {
    if (cachedToken && cachedToken.expires > Date.now() + 30000) return cachedToken.value;
    let response;
    try { response = await fetcher(`${auth}/token/anonymous`, { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' } }); }
    catch { throw new Error('Could not reach Neon Auth. Check the connection, Auth setup, and whether this site origin is allowed.'); }
    if (!response.ok) throw new Error(`Neon Auth could not issue an anonymous token (${response.status}). Check Auth setup and allowed origins.`);
    let body;
    try { body = await response.json(); } catch { throw new Error('Neon Auth returned an invalid token response.'); }
    if (!body || typeof body.token !== 'string' || !body.token || !Number.isFinite(body.expires_at)) throw new Error('Neon Auth returned an invalid token response.');
    cachedToken = { value: body.token, expires: body.expires_at * 1000 };
    return cachedToken.value;
  }
  async function query(table, params, retry = true) {
    const { auth, data } = endpoints();
    const bearer = await token(auth);
    const url = new URL(`${data}/${table}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    let response;
    try { response = await fetcher(url.href, { method: 'GET', credentials: 'omit', headers: { Authorization: `Bearer ${bearer}`, 'Accept-Profile': 'tldr', Accept: 'application/json' } }); }
    catch { throw new Error('Could not reach the Data API. Check your connection and Data API URL.'); }
    if (response.status === 401 && retry) { cachedToken = null; return query(table, params, false); }
    if (!response.ok) throw new Error(`The Data API could not load this briefing (${response.status}). Check anonymous read access, RLS policies, and the exposed tldr schema.`);
    let rows;
    try { rows = await response.json(); } catch { throw new Error('The Data API returned an invalid response.'); }
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || !safeStoredId(row.id))) throw new Error('The Data API returned an invalid response.');
    return rows;
  }
  async function allRows(table, params) {
    const result = [];
    const cursors = new Set();
    // Use keyset pagination: a newly published edition cannot shift later pages.
    let nextParams = { ...params };
    for (;;) {
      const page = await query(table, { ...nextParams, limit: '200' });
      if (!page.length) return result;
      result.push(...page);
      if (table === 'briefings') {
        const cursor = page.at(-1).edition_date;
        if (typeof cursor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(cursor) || cursors.has(cursor)) throw new Error('The Data API returned an invalid or repeated edition page.');
        cursors.add(cursor);
        nextParams = { ...params, edition_date: `lt.${cursor}` };
      } else {
        const cursor = page.at(-1).display_order;
        if (!Number.isSafeInteger(cursor) || cursor < 1 || cursors.has(cursor)) throw new Error('The Data API returned an invalid or repeated story page.');
        cursors.add(cursor);
        nextParams = { ...params, display_order: `gt.${cursor}` };
      }
    }
  }
  function safeStoredId(value) { return typeof value === 'string' ? /^\d+$/.test(value) : Number.isSafeInteger(value) && value >= 0; }
  return {
    listBriefings: () => allRows('briefings', { select: 'id,edition_date,title,coverage_note', order: 'edition_date.desc' }),
    listStories: (id) => {
      if (!safeStoredId(id)) throw new Error('Invalid briefing ID.');
      return allRows('stories', { select: 'id,display_order,headline,summary,source_links,action_note,image_url,image_alt', briefing_id: `eq.${id}`, order: 'display_order.asc' });
    },
  };
}
function safeUrl(value) { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; } }
function formatDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Date unavailable';
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
}
if (typeof module !== 'undefined') module.exports = { createDataClient, safeUrl, formatDate, authUrlFromDataApi };

if (typeof document !== 'undefined') {
  const themeToggle = document.querySelector('.theme-toggle');
  const navToggle = document.querySelector('.mobile-nav-toggle');
  const nav = document.querySelector('.header-nav');
  if (themeToggle) themeToggle.addEventListener('click', () => {
    const light = document.documentElement.classList.toggle('light');
    themeToggle.setAttribute('aria-pressed', String(light));
    themeToggle.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    themeToggle.querySelector('.night').classList.toggle('active', !light);
    themeToggle.querySelector('.day').classList.toggle('active', light);
  });
  if (navToggle && nav) {
    const closeNav = () => { navToggle.setAttribute('aria-expanded', 'false'); navToggle.setAttribute('aria-label', 'Open navigation'); document.body.classList.remove('nav-open'); };
    navToggle.addEventListener('click', () => {
      const open = navToggle.getAttribute('aria-expanded') !== 'true';
      navToggle.setAttribute('aria-expanded', String(open));
      navToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
      document.body.classList.toggle('nav-open', open);
    });
    nav.addEventListener('click', event => { if (event.target.closest('a')) closeNav(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && document.body.classList.contains('nav-open')) { closeNav(); navToggle.focus(); } });
  }
  const client = createDataClient(PUBLIC_CONFIG);
  const ui = Object.fromEntries(['edition-label', 'edition-date', 'edition-title', 'coverage-note', 'status', 'stories', 'archive-list', 'latest-link'].map(id => [id, document.getElementById(id)]));
  let editions = [];
  let activeId = null;
  let requestVersion = 0;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function setStatus(code, message, retry) {
    const status = ui.status;
    status.replaceChildren(element('span', 'state-code', `// ${code}`), element('p', '', message));
    if (retry) {
      const button = element('button', 'retry-button', 'Try again ↻');
      button.type = 'button';
      button.addEventListener('click', retry);
      status.append(button);
    }
    status.hidden = false;
  }
  function renderArchive() {
    ui['archive-list'].replaceChildren();
    if (!editions.length) {
      ui['archive-list'].append(element('p', 'archive-placeholder', 'No editions to show yet.'));
      return;
    }
    editions.forEach((edition, index) => {
      const button = element('button', 'archive-item');
      button.type = 'button';
      button.setAttribute('aria-current', String(String(edition.id) === String(activeId)));
      const detail = element('span');
      detail.append(element('strong', '', formatDate(edition.edition_date)), element('small', '', index === 0 ? 'Latest edition' : String(edition.title || 'Briefing')));
      button.append(detail, element('span', '', '↗'));
      button.addEventListener('click', () => { selectEdition(edition); document.getElementById('content').focus({ preventScroll: true }); document.getElementById('content').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      ui['archive-list'].append(button);
    });
  }
  function renderStory(story, index) {
    const article = element('article', 'story');
    const content = element('div', 'story-content');
    article.append(element('span', 'story-number', String(index + 1).padStart(2, '0')), content);
    content.append(element('h3', '', String(story.headline || 'Untitled story')), element('p', '', String(story.summary || '')));
    if (story.action_note) {
      const note = element('p', 'action-note');
      note.append(element('span', 'action-label', 'TAKE NOTE'), document.createTextNode(String(story.action_note)));
      content.append(note);
    }
    const imageUrl = safeUrl(story.image_url);
    if (imageUrl) {
      const image = element('img', 'story-image');
      image.src = imageUrl;
      image.alt = String(story.image_alt || '');
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.remove(), { once: true });
      content.append(image);
    }
    const links = Array.isArray(story.source_links) ? story.source_links : [];
    const sources = element('div', 'story-sources');
    links.forEach((source) => {
      const href = source && safeUrl(source.url);
      if (!href) return;
      const link = element('a', '', `${String(source.label || new URL(href).hostname)} ↗`);
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      sources.append(link);
    });
    if (sources.childElementCount) { sources.prepend(element('span', 'source-label', 'SOURCE /')); content.append(sources); }
    return article;
  }
  async function selectEdition(edition) {
    const version = ++requestVersion;
    activeId = edition.id;
    renderArchive();
    ui['edition-label'].textContent = String(edition.id) === String(editions[0]?.id) ? 'LATEST EDITION' : 'FROM THE ARCHIVE';
    ui['edition-date'].textContent = formatDate(edition.edition_date).toUpperCase();
    ui['edition-title'].replaceChildren(document.createTextNode(String(edition.title || 'The briefing')), element('span', 'accent', '.'));
    ui['coverage-note'].textContent = String(edition.coverage_note || '');
    ui['coverage-note'].hidden = !edition.coverage_note;
    ui.stories.replaceChildren();
    setStatus('LOADING', 'Fetching this edition…');
    try {
      const stories = await client.listStories(edition.id);
      if (version !== requestVersion) return;
      if (!stories.length) { setStatus('EMPTY', 'There are no stories in this edition yet.'); return; }
      ui.status.hidden = true;
      ui.stories.replaceChildren(...stories.map(renderStory));
    } catch (error) {
      if (version === requestVersion) setStatus('UNAVAILABLE', error.message || 'Could not load this edition.', () => selectEdition(edition));
    }
  }
  async function start() {
    ++requestVersion;
    activeId = null;
    editions = [];
    ui.stories.replaceChildren();
    ui['coverage-note'].hidden = true;
    ui['edition-date'].textContent = 'THE LATEST';
    ui['edition-title'].replaceChildren(document.createTextNode('Your next read'), element('span', 'accent', '.'));
    ui['edition-label'].textContent = 'LATEST EDITION';
    ui['archive-list'].replaceChildren(element('p', 'archive-placeholder', 'Loading editions…'));
    setStatus('LOADING', 'Fetching the latest briefing…');
    try {
      const rows = await client.listBriefings();
      editions = rows;
      renderArchive();
      if (!rows.length) { setStatus('EMPTY', 'No briefings have been published yet. Check back soon.'); return; }
      await selectEdition(rows[0]);
    } catch (error) {
      ui['archive-list'].replaceChildren(element('p', 'archive-placeholder', 'Archive unavailable.'));
      setStatus('UNAVAILABLE', error.message || 'Could not load the briefing.', start);
    }
  }
  ui['latest-link'].addEventListener('click', () => { if (editions.length) selectEdition(editions[0]); });
  start();
}
