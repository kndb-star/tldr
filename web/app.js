'use strict';

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function isValidSection(value) {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function createDataClient(config = {}, fetcher = globalThis.fetch) {
  const baseUrl = config.baseUrl || (typeof document !== 'undefined' ? document.baseURI : undefined);
  function dataUrl(path) {
    try {
      return new URL(`data/${path}`, baseUrl).href;
    } catch {
      throw new Error('The briefing data could not be located.');
    }
  }
  async function fetchJson(path) {
    const url = dataUrl(path);
    let response;
    try {
      response = await fetcher(url, { headers: { Accept: 'application/json' }, cache: 'no-cache' });
    } catch {
      throw new Error('Could not reach the briefing data. Check your connection.');
    }
    if (!response.ok) throw new Error(`The briefing data could not be loaded (${response.status}).`);
    try {
      return await response.json();
    } catch {
      throw new Error('The briefing data returned an invalid response.');
    }
  }
  function isText(value) { return typeof value === 'string'; }
  function checkSection(section) {
    if (!isValidSection(section)) throw new Error('Invalid briefing section.');
    return section;
  }
  async function listSections() {
    const body = await fetchJson('sections.json');
    if (!body || typeof body !== 'object' || !Array.isArray(body.sections)) throw new Error('The sections list is invalid.');
    const seen = new Set();
    return body.sections.map(section => {
      if (!section || typeof section !== 'object' || !isValidSection(section.id) || seen.has(section.id) ||
          !isText(section.label) || !section.label.trim() || !isText(section.rule) || !section.rule.trim()) {
        throw new Error('The sections list is invalid.');
      }
      seen.add(section.id);
      return { id: section.id, label: section.label, rule: section.rule };
    });
  }
  async function listEditions(section = 'tech') {
    const body = await fetchJson(`${checkSection(section)}/index.json`);
    if (!body || typeof body !== 'object' || !Array.isArray(body.editions)) throw new Error('The briefing index is invalid.');
    const seen = new Set();
    const editions = body.editions.map(edition => {
      if (!edition || typeof edition !== 'object' || !isValidDate(edition.edition_date) || !isText(edition.title) ||
          !Array.isArray(edition.headlines) || edition.headlines.some(headline => !isText(headline)) || seen.has(edition.edition_date)) {
        throw new Error('The briefing index is invalid.');
      }
      seen.add(edition.edition_date);
      return { edition_date: edition.edition_date, title: edition.title, headlines: edition.headlines };
    });
    return editions.sort((a, b) => b.edition_date.localeCompare(a.edition_date));
  }
  async function getEdition(section, editionDate) {
    checkSection(section);
    if (!isValidDate(editionDate)) throw new Error('Invalid edition date.');
    const body = await fetchJson(`${section}/${editionDate}.json`);
    if (!body || typeof body !== 'object' || body.edition_date !== editionDate || !isText(body.title) ||
        !(body.coverage_note == null || isText(body.coverage_note)) || !(body.source_run_at == null || isText(body.source_run_at)) ||
        !Array.isArray(body.stories)) {
      throw new Error('The briefing data is invalid.');
    }
    const seenOrders = new Set();
    const stories = body.stories.map(story => {
      if (!story || typeof story !== 'object' || !Number.isSafeInteger(story.display_order) || story.display_order < 1 ||
          seenOrders.has(story.display_order) || !isText(story.headline) || !isText(story.summary) ||
          !Array.isArray(story.source_links) || !(story.action_note == null || isText(story.action_note)) ||
          !(story.image_url == null || isText(story.image_url)) || !(story.image_alt == null || isText(story.image_alt))) {
        throw new Error('The briefing data is invalid.');
      }
      seenOrders.add(story.display_order);
      if (!story.source_links.length || story.source_links.some(link => !link || typeof link !== 'object' || !isText(link.label) || !isText(link.url))) {
        throw new Error('The briefing data is invalid.');
      }
      return story;
    }).sort((a, b) => a.display_order - b.display_order);
    return {
      edition_date: body.edition_date,
      title: body.title,
      coverage_note: body.coverage_note ?? null,
      source_run_at: body.source_run_at ?? null,
      stories,
    };
  }
  return { listSections, listEditions, getEdition };
}

function safeUrl(value) { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; } }
function formatDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Date unavailable';
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
}
if (typeof module !== 'undefined') module.exports = { createDataClient, safeUrl, formatDate, isValidDate, isValidSection };

if (typeof document !== 'undefined') {
  const year = document.getElementById('copyright-year');
  if (year) year.textContent = String(new Date().getFullYear());
  const themeToggle = document.querySelector('.theme-toggle');
  if (themeToggle) themeToggle.addEventListener('click', () => {
    const light = document.documentElement.classList.toggle('light');
    themeToggle.setAttribute('aria-pressed', String(light));
    themeToggle.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    themeToggle.querySelector('.night').classList.toggle('active', !light);
    themeToggle.querySelector('.day').classList.toggle('active', light);
  });
  const client = createDataClient();
  const ui = Object.fromEntries(['briefing-label', 'edition-date', 'coverage-note', 'status', 'stories', 'archive-list', 'section-tabs'].map(id => [id, document.getElementById(id)]));
  let sections = [];
  let tabs = [];
  let activeSection = null;
  let editions = [];
  let activeDate = null;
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
  function renderTabs() {
    ui['section-tabs'].replaceChildren();
    tabs = sections.map(section => {
      const tab = element('button', 'section-tab', section.label);
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.dataset.section = section.id;
      tab.setAttribute('aria-selected', 'false');
      tab.addEventListener('click', () => loadSection(section.id));
      ui['section-tabs'].append(tab);
      return tab;
    });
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
      button.setAttribute('aria-current', String(edition.edition_date === activeDate));
      const detail = element('span');
      detail.append(element('strong', '', formatDate(edition.edition_date)), element('small', '', index === 0 ? 'Latest edition' : String(edition.title || 'Briefing')));
      button.append(detail);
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
    const section = activeSection;
    activeDate = edition.edition_date;
    renderArchive();
    ui['edition-date'].textContent = formatDate(edition.edition_date).toUpperCase();
    ui['coverage-note'].textContent = '';
    ui['coverage-note'].hidden = true;
    ui.stories.replaceChildren();
    setStatus('LOADING', 'Fetching this edition…');
    try {
      const briefing = await client.getEdition(section, edition.edition_date);
      if (version !== requestVersion) return;
      ui['coverage-note'].textContent = String(briefing.coverage_note || '');
      ui['coverage-note'].hidden = !briefing.coverage_note;
      if (!briefing.stories.length) { setStatus('EMPTY', 'There are no stories in this edition yet.'); return; }
      ui.status.hidden = true;
      ui.stories.replaceChildren(...briefing.stories.map(renderStory));
    } catch (error) {
      if (version === requestVersion) setStatus('UNAVAILABLE', error.message || 'Could not load this edition.', () => selectEdition(edition));
    }
  }
  async function loadSection(sectionId) {
    const section = sections.find(item => item.id === sectionId);
    if (!section) return;
    const version = ++requestVersion;
    activeSection = sectionId;
    activeDate = null;
    editions = [];
    ui['briefing-label'].textContent = section.rule;
    tabs.forEach(tab => {
      const current = tab.dataset.section === sectionId;
      tab.classList.toggle('active', current);
      tab.setAttribute('aria-selected', String(current));
    });
    ui.stories.replaceChildren();
    ui['coverage-note'].textContent = '';
    ui['coverage-note'].hidden = true;
    ui['edition-date'].textContent = 'THE LATEST';
    ui['archive-list'].replaceChildren(element('p', 'archive-placeholder', 'Loading editions…'));
    setStatus('LOADING', 'Fetching the latest briefing…');
    try {
      const rows = await client.listEditions(sectionId);
      if (version !== requestVersion) return;
      editions = rows;
      renderArchive();
      if (!rows.length) { setStatus('EMPTY', 'No briefings have been published yet. Check back soon.'); return; }
      await selectEdition(rows[0]);
    } catch (error) {
      if (version !== requestVersion) return;
      ui['archive-list'].replaceChildren(element('p', 'archive-placeholder', 'Archive unavailable.'));
      setStatus('UNAVAILABLE', error.message || 'Could not load the briefing.', () => loadSection(sectionId));
    }
  }
  async function start() {
    const version = ++requestVersion;
    sections = [];
    tabs = [];
    activeSection = null;
    activeDate = null;
    editions = [];
    ui['section-tabs'].replaceChildren();
    ui['briefing-label'].textContent = "Today's Briefing";
    ui.stories.replaceChildren();
    ui['coverage-note'].textContent = '';
    ui['coverage-note'].hidden = true;
    ui['edition-date'].textContent = 'THE LATEST';
    ui['archive-list'].replaceChildren(element('p', 'archive-placeholder', 'Loading editions…'));
    setStatus('LOADING', 'Fetching briefing sections…');
    try {
      const loaded = await client.listSections();
      if (version !== requestVersion) return;
      sections = loaded;
      renderTabs();
      if (!sections.length) { setStatus('EMPTY', 'No briefing sections have been published yet.'); return; }
      await loadSection(sections[0].id);
    } catch (error) {
      if (version !== requestVersion) return;
      ui['archive-list'].replaceChildren(element('p', 'archive-placeholder', 'Archive unavailable.'));
      setStatus('UNAVAILABLE', error.message || 'Could not load the briefing.', start);
    }
  }
  start();
}
