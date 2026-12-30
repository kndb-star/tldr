const test = require('node:test');
const assert = require('node:assert/strict');
const { createDataClient, safeUrl, formatDate, authUrlFromDataApi } = require('../web/app.js');

test('derives Managed Better Auth from the public Neon Data API URL', () => {
  assert.equal(authUrlFromDataApi('https://ep-example.apirest.c-2.us-east-1.aws.neon.tech/neondb/rest/v1'), 'https://ep-example.neonauth.c-2.us-east-1.aws.neon.tech/neondb/auth');
  assert.throws(() => authUrlFromDataApi('postgres://user:secret@db.example/test'), /not configured/i);
});

test('configuration is required before any request', async () => {
  let requested = false;
  const client = createDataClient({ authUrl: '', dataApiUrl: '' }, async () => { requested = true; });
  await assert.rejects(() => client.listBriefings(), /not configured/i);
  assert.equal(requested, false);
});

test('queries editions and stories using an anonymous bearer token and tldr schema', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/token/anonymous')) return Response.json({ token: 'public-guest-token', expires_at: Math.floor(Date.now() / 1000) + 3600 });
    if (new URL(url).searchParams.has('edition_date') || new URL(url).searchParams.has('display_order')) return Response.json([]);
    if (String(url).includes('/briefings?')) return Response.json([{ id: 17, edition_date: '2026-12-30', title: 'Test' }]);
    if (String(url).includes('/stories?')) return Response.json([{ id: 2, display_order: 1 }]);
    return new Response('', { status: 404 });
  };
  const client = createDataClient({ authUrl: 'https://auth.example.test/db/auth', dataApiUrl: 'https://api.example.test/db/rest/v1' }, fetcher);
  assert.equal((await client.listBriefings())[0].id, 17);
  assert.equal((await client.listStories(17))[0].id, 2);
  assert.equal(calls.length, 5);
  assert.match(calls[0].url, /\/auth\/token\/anonymous$/);
  for (const call of calls.slice(1)) {
    assert.equal(call.options.headers.Authorization, 'Bearer public-guest-token');
    assert.equal(call.options.headers['Accept-Profile'], 'tldr');
    assert.equal(call.options.method, 'GET');
  }
  assert.equal(new URL(calls[1].url).searchParams.get('order'), 'edition_date.desc');
  assert.equal(new URL(calls[3].url).searchParams.get('briefing_id'), 'eq.17');
  assert.equal(new URL(calls[3].url).searchParams.get('order'), 'display_order.asc');
});

test('formats date-only values without shifting timezones', () => {
  assert.equal(formatDate('2026-12-30'), 'December 30, 2026');
  assert.equal(formatDate('not-a-date'), 'Date unavailable');
});

test('only safe absolute web URLs are usable for content', () => {
  assert.equal(safeUrl('https://example.com/news'), 'https://example.com/news');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('//evil.test/image'), null);
  assert.equal(safeUrl('https://user:pass@example.com/'), null);
});

test('archive keyset pagination fetches editions under a server row cap', async () => {
  const cursors = [];
  const rows = [{ id: 3, edition_date: '2026-12-30' }, { id: 2, edition_date: '2026-12-29' }, { id: 1, edition_date: '2026-12-28' }];
  const fetcher = async (url) => {
    if (String(url).includes('/token/anonymous')) return Response.json({ token: 'guest', expires_at: Math.floor(Date.now()/1000)+3600 });
    const cursor = new URL(url).searchParams.get('edition_date');
    cursors.push(cursor);
    return Response.json(rows.filter(row => !cursor || row.edition_date < cursor.slice(3)).slice(0, 2));
  };
  const client = createDataClient({ authUrl: 'https://auth.test/x/auth', dataApiUrl: 'https://api.test/x/rest/v1' }, fetcher);
  assert.deepEqual((await client.listBriefings()).map(row => row.id), [3, 2, 1]);
  assert.deepEqual(cursors, [null, 'lt.2026-12-29', 'lt.2026-12-28']);
});

test('rejects a repeated page instead of looping forever', async () => {
  const client = createDataClient({ authUrl: 'https://auth.test/x/auth', dataApiUrl: 'https://api.test/x/rest/v1' }, async url => String(url).includes('/token/anonymous') ? Response.json({ token: 'guest', expires_at: 9999999999 }) : Response.json([{ id: 1, edition_date: '2026-12-30' }]));
  await assert.rejects(() => client.listBriefings(), /repeated edition page/i);
});

test('retries an expired token once on 401 and stops on repeated unauthorized responses', async () => {
  let tokens = 0, queries = 0;
  const client = createDataClient({ authUrl: 'https://auth.test/x/auth', dataApiUrl: 'https://api.test/x/rest/v1' }, async url => {
    if (String(url).includes('/token/anonymous')) { tokens++; return Response.json({ token: `guest-${tokens}`, expires_at: Math.floor(Date.now()/1000)+3600 }); }
    queries++;
    return new Response('', { status: 401 });
  });
  await assert.rejects(() => client.listBriefings(), /401/);
  assert.equal(tokens, 2);
  assert.equal(queries, 2);
});

test('surfaces denied permissions and malformed token responses', async () => {
  const config = { authUrl: 'https://auth.test/x/auth', dataApiUrl: 'https://api.test/x/rest/v1' };
  const denied = createDataClient(config, async url => String(url).includes('/token/anonymous') ? Response.json({ token: 'guest', expires_at: 9999999999 }) : new Response('', { status: 403 }));
  await assert.rejects(() => denied.listBriefings(), /403.*anonymous read access/i);
  const malformed = createDataClient(config, async () => Response.json({ not_token: true }));
  await assert.rejects(() => malformed.listBriefings(), /invalid token response/i);
});

test('invalid or network-failed responses surface useful errors', async () => {
  const config = { authUrl: 'https://auth.test/x/auth', dataApiUrl: 'https://api.test/x/rest/v1' };
  const network = createDataClient(config, async () => { throw new TypeError('offline'); });
  await assert.rejects(() => network.listBriefings(), /could not reach neon auth/i);
  const badRows = createDataClient(config, async url => String(url).includes('/token/anonymous') ? Response.json({ token: 'guest', expires_at: 9999999999 }) : Response.json({ bad: 'shape' }));
  await assert.rejects(() => badRows.listBriefings(), /invalid response/i);
});

test('rejects credential-bearing or insecure endpoints and invalid story IDs', async () => {
  for (const bad of ['postgres://user:pass@db/x/auth', 'https://user:pass@auth.test/x/auth', 'http://auth.test/x/auth', 'https://auth.test/x/auth?secret=key']) {
    const client = createDataClient({ authUrl: bad, dataApiUrl: 'https://api.test/x/rest/v1' }, async () => assert.fail('must not request'));
    await assert.rejects(() => client.listBriefings(), /not configured/i);
  }
  const client = createDataClient({}, async () => assert.fail('must not request'));
  assert.throws(() => client.listStories('1,2'), /invalid briefing id/i);
  assert.throws(() => client.listStories(Number.MAX_SAFE_INTEGER + 1), /invalid briefing id/i);
});
