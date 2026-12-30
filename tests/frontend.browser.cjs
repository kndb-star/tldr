// Serve web/ on port 8765, then run: node tests/frontend.browser.cjs
// Uses a locally installed Playwright and Chrome/Edge. Routes are fixtures, not live Neon.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const baseUrl = process.env.FRONTEND_TEST_URL || 'http://127.0.0.1:8765/';

(async () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'web', 'app.js'), 'utf8')
    .replace("dataApiUrl: '',", "authUrl: 'https://auth.test/db/auth', dataApiUrl: 'https://api.test/db/rest/v1',");
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  try {
    const unconfigured = await browser.newPage();
    const unconfiguredRequests = [];
    unconfigured.on('request', request => { if (/\/(token\/anonymous|briefings|stories)/.test(request.url())) unconfiguredRequests.push(request.url()); });
    await unconfigured.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await unconfigured.getByText('The briefing is not configured.', { exact: false }).waitFor();
    assert.equal(unconfiguredRequests.length, 0);
    await unconfigured.getByRole('button', { name: /Try again/ }).click();
    await unconfigured.getByText('The briefing is not configured.', { exact: false }).waitFor();
    await unconfigured.close();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route(new URL('app.js', baseUrl).href, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: app }));
    const calls = [];
    await page.route('https://auth.test/**', route => {
      calls.push(route.request().method() + ' ' + route.request().url());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 'fixture-guest', expires_at: Math.floor(Date.now()/1000)+3600 }) });
    });
    await page.route('https://api.test/**', async route => {
      const request = route.request(), url = new URL(request.url());
      calls.push(request.method() + ' ' + request.url());
      assert.equal(request.headers().authorization, 'Bearer fixture-guest');
      assert.equal(request.headers()['accept-profile'], 'tldr');
      const editions = [{ id: 2, edition_date: '2026-12-30', title: 'Tech TL;DR', coverage_note: 'Coverage note: a useful caveat.' }, { id: 1, edition_date: '2026-12-29', title: 'Previous edition' }];
      const stories = url.searchParams.get('briefing_id') === 'eq.1' ? [{ id: 11, display_order: 1, headline: 'Archive story', summary: 'Earlier edition.', source_links: [] }] : [
        { id: 21, display_order: 1, headline: 'A developer headline', summary: 'A concise story. <img src=x onerror=alert(1)>', source_links: [{ label: 'Trusted source', url: 'https://example.com/news' }, { label: 'Bad source', url: 'javascript:alert(1)' }], action_note: 'Check the release notes.', image_url: 'javascript:alert(1)' },
        { id: 22, display_order: 2, headline: 'Another story worth knowing', summary: 'More context for curious readers.', source_links: [] }
      ];
      const rows = url.pathname.endsWith('/briefings') ? editions : stories;
      const cursor = url.searchParams.get('edition_date') || url.searchParams.get('display_order');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(cursor ? [] : rows) });
    });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.story');
    assert.equal(await page.locator('form, .account, [id^="auth-"]').count(), 0, 'public site has no account controls');
    assert.equal(await page.locator('script[src*="auth-bundle"]').count(), 0, 'public site loads no account bundle');
    assert.equal(await page.locator('.story').count(), 2);
    assert.equal(await page.locator('#edition-title').innerText(), 'Tech TL;DR.');
    assert.match(await page.locator('#coverage-note').innerText(), /useful caveat/);
    assert.match(await page.locator('.action-note').innerText(), /Check the release notes/);
    assert.match(await page.locator('.story p').first().innerText(), /<img src=x/);
    assert.equal(await page.locator('.story img').count(), 0);
    assert.equal(await page.locator('.story a').count(), 1);
    assert.equal(await page.locator('.story a').first().getAttribute('href'), 'https://example.com/news');
    assert.equal(await page.locator('.story a').first().getAttribute('rel'), 'noopener noreferrer');
    await page.screenshot({ path: path.join(process.env.LOCALAPPDATA, 'hermes/cache/scratch/tldr-desktop.png'), fullPage: true });
    await page.locator('.archive-item').nth(1).click();
    await page.getByRole('heading', { name: 'Archive story' }).waitFor();
    assert.equal(await page.locator('#edition-title').innerText(), 'Previous edition.');
    assert.equal(await page.locator('.archive-item').nth(1).getAttribute('aria-current'), 'true');
    await page.locator('#latest-link').click();
    await page.getByRole('heading', { name: 'A developer headline' }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    assert.match(await page.locator('#archive-title').innerText(), /Previous\s+editions/);
    await page.screenshot({ path: path.join(process.env.LOCALAPPDATA, 'hermes/cache/scratch/tldr-mobile.png'), fullPage: true });
    await page.route('https://api.test/**', route => route.fulfill({ status: 403, contentType: 'application/json', body: '{}' }));
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.locator('#latest-link').click();
    await page.getByText(/Data API could not load this briefing \(403\)/).waitFor();
    assert.equal(await page.locator('.story').count(), 0);
    assert.equal(await page.locator('.retry-button').count(), 1);
    assert.deepEqual(pageErrors, []);
    assert(calls.every(call => call.startsWith('GET ')));
    console.log('PASS: mocked browser flow, archive/latest navigation, safe links/text, notes, mobile overflow; no page errors');
    console.log(`PASS: ${calls.length} read-only fixture requests`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
