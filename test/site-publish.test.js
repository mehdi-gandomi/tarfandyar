'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');
const { articleFromDraft } = require('../src/site-publish');

function fakeGithub(state) {
  return async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    state.calls.push({ url, method, body, headers: init.headers || {} });
    const json = (status, data) => ({ ok: status < 300, status, json: async () => data });
    if (url === 'https://mgandomi.ir/fa/blog/redis-queue-tips/') {
      return { ok: state.live, status: state.live ? 200 : 404, json: async () => ({}) };
    }
    if (url.endsWith('/repos/mehdi-gandomi/mehdi-gandomi.github.io')) {
      return json(200, { full_name: 'mehdi-gandomi/mehdi-gandomi.github.io' });
    }
    if (url.includes('/contents/content/articles?ref=main')) {
      return json(200, Object.keys(state.files).map(name => ({ name })));
    }
    const match = url.match(/\/contents\/(content\/articles\/[^?]+)/);
    if (match) {
      const filePath = match[1];
      const name = path.basename(filePath);
      if (method === 'GET') {
        if (!state.files[name]) return json(404, { message: 'Not Found' });
        return json(200, {
          sha: state.files[name].sha,
          content: Buffer.from(state.files[name].content).toString('base64'),
        });
      }
      if (method === 'PUT') {
        const content = Buffer.from(body.content, 'base64').toString('utf8');
        state.files[name] = { content, sha: 'sha-' + Math.random().toString(16).slice(2) };
        return json(state.files[name] ? 200 : 201, { commit: { sha: 'commit-123' } });
      }
      if (method === 'DELETE') {
        delete state.files[name];
        return json(200, { commit: { sha: 'commit-delete' } });
      }
    }
    return json(404, { message: 'unexpected ' + url });
  };
}
function makeApp(state, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-site-'));
  return createApp({
    env: { SEED_DEMO: '0', SITE_GITHUB_TOKEN: 'test-github-token', ...env },
    dataFile: path.join(dir, 'db.json'),
    logger: { log() {} },
    fetchFn: fakeGithub(state),
  });
}
const draftInput = {
  title: 'نکته‌های صف Redis', slug: 'redis-queue-tips', excerpt: 'خلاصهٔ کاربردی صف Redis',
  metaDescription: 'خلاصهٔ کاربردی صف Redis', category: 'برنامه‌نویسی', tags: ['redis'],
  bodyMarkdown: '# نکته‌های صف Redis\n\n' + 'این متن مقاله است و مراحل عملی را توضیح می‌دهد. '.repeat(8)
    + '\n\n## منبع\n\nhttps://instagram.com/reel/TEST',
  sources: ['https://instagram.com/reel/TEST'], itemIds: [],
};

test('نگاشت مقاله به اسکیمای mgandomi.ir و اعتبارسنجی slug', () => {
  const article = articleFromDraft(draftInput, new Date('2026-12-30T00:00:00Z'));
  assert.equal(article.slug, 'redis-queue-tips');
  assert.equal(article.date, '2026-12-30');
  assert.equal(article.fa.title, draftInput.title);
  assert.ok(!article.fa.body.startsWith('# نکته‌های'));
  assert.ok(article.readTime >= 1);
  assert.throws(() => articleFromDraft({ ...draftInput, slug: 'اسلاگ فارسی' }), /slug/);
});

test('انتشار، به‌روزرسانی، وضعیت زنده و برداشتن مقاله با GitHub جعلی', async () => {
  const state = { files: {}, calls: [], live: false };
  const app = makeApp(state);
  const draft = app.store.createDraft(draftInput);
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + app.server.address().port;
    let res = await fetch(`${base}/api/drafts/${draft.id}/publish`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    assert.equal(res.status, 200);
    let data = await res.json();
    assert.equal(data.draft.status, 'published');
    assert.equal(data.url, 'https://mgandomi.ir/fa/blog/redis-queue-tips/');
    assert.ok(state.files['redis-queue-tips.json']);
    assert.ok(!JSON.stringify(data).includes('test-github-token'));

    res = await fetch(`${base}/api/drafts/${draft.id}/publish-status`);
    data = await res.json();
    assert.equal(data.status.state, 'waiting_build');
    state.live = true;
    res = await fetch(`${base}/api/drafts/${draft.id}/publish-status`);
    assert.equal((await res.json()).status.state, 'live');

    // به‌روزرسانی همان پیش‌نویس مجاز است، slug تکراری برای پیش‌نویس دیگر نه.
    res = await fetch(`${base}/api/drafts/${draft.id}/publish`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    assert.equal(res.status, 200);
    const other = app.store.createDraft({ ...draftInput, title: 'مقالهٔ دیگر' });
    res = await fetch(`${base}/api/drafts/${other.id}/publish`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /قبلاً روی سایت هست/);

    res = await fetch(`${base}/api/drafts/${draft.id}/unpublish`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(app.store.getDraft(draft.id).status, 'draft');
    assert.ok(!state.files['redis-queue-tips.json']);
  } finally { app.server.close(); }
});

test('تنظیمات انتشار: توکن پنل رمزگذاری و به مرورگر برگردانده نمی‌شود', async () => {
  const state = { files: {}, calls: [], live: false };
  const app = makeApp(state, { SITE_GITHUB_TOKEN: '' });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + app.server.address().port;
    let res = await fetch(base + '/api/site-publish/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'panel-secret-token' }),
    });
    let data = await res.json();
    assert.equal(data.settings.hasToken, true);
    assert.equal(data.settings.tokenSource, 'panel');
    assert.ok(!JSON.stringify(data).includes('panel-secret-token'));
    assert.ok(!JSON.stringify(app.store.getSitePublishSettings()).includes('panel-secret-token'));
    res = await fetch(base + '/api/site-publish/test', { method: 'POST' });
    data = await res.json();
    assert.equal(data.result.ok, true);
  } finally { app.server.close(); }
});

test('بازنویسی AI و زمان‌بندی انتشار', async () => {
  const state = { files: {}, calls: [], live: false };
  const github = fakeGithub(state);
  const fetchFn = async (url, init) => {
    if (url.endsWith('/chat/completions')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({
            title: 'عنوان بازنویسی‌شده', slug: 'rewritten-redis-tips',
            excerpt: 'خلاصهٔ تازه', metaDescription: 'متای تازه',
            bodyMarkdown: 'متن بازنویسی‌شدهٔ مقاله با مراحل عملی و منبع. '.repeat(8),
            en: { title: 'Rewritten Redis Tips', excerpt: 'Fresh summary', bodyMarkdown: 'Rewritten article body with practical steps and source. '.repeat(8) },
          }) } }],
          usage: { prompt_tokens: 100, completion_tokens: 200 },
        }),
      };
    }
    return github(url, init);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-rewrite-'));
  const app = createApp({
    env: {
      SEED_DEMO: '0', SITE_GITHUB_TOKEN: 'test-github-token',
      LLM_BASE_URL: 'https://llm.example/v1', LLM_API_KEY: 'llm-test-key', LLM_MODEL: 'test-model',
    },
    dataFile: path.join(dir, 'db.json'), logger: { log() {} }, fetchFn,
  });
  const item = app.store.createItem({
    sourceType: 'telegram', sourceUrl: 'https://instagram.com/reel/TEST',
    title: 'صف Redis', caption: 'نکتهٔ صف با Redis',
  }).item;
  const draft = app.store.createDraft({ ...draftInput, itemIds: [item.id] });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + app.server.address().port;
    let res = await fetch(`${base}/api/drafts/${draft.id}/rewrite`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeEnglish: true }),
    });
    assert.equal(res.status, 200);
    let data = await res.json();
    assert.equal(data.draft.slug, 'rewritten-redis-tips');
    assert.equal(data.draft.enTitle, 'Rewritten Redis Tips');
    assert.equal(data.draft.rewriteUsage.promptTokens, 100);

    const past = new Date(Date.now() - 60000).toISOString();
    res = await fetch(`${base}/api/drafts/${draft.id}/schedule`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scheduledAt: past }),
    });
    assert.equal((await res.json()).draft.status, 'scheduled');
    const due = await app.runDuePublishes(new Date());
    assert.equal(due.published, 1);
    assert.equal(app.store.getDraft(draft.id).status, 'published');
    assert.ok(state.files['rewritten-redis-tips.json']);
  } finally { app.server.close(); }
});
