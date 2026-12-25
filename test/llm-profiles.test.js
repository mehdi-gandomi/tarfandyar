'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');
const { testLlmConnection } = require('../src/llm-profiles');

async function withServer(env, fetchFn, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-llm-'));
  const dataFile = path.join(dir, 'db.json');
  const { server } = createApp({ env: { SEED_DEMO: '0', ...env }, dataFile, fetchFn });
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try { await fn(base, dataFile); } finally { server.close(); }
}
const json = (method, body) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

function fakeLlmFetch(calls) {
  return async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (String(url).endsWith('/models')) {
      return {
        ok: true, status: 200,
        json: async () => ({ data: [{ id: 'deepseek-flash' }, { id: 'openai/gpt-oss-120b' }] }),
      };
    }
    const body = JSON.parse(opts.body || '{}');
    const system = body.messages && body.messages[0] && body.messages[0].content || '';
    const content = system.includes('needsTranscript')
      ? JSON.stringify({ needsTranscript: false, reason: 'کپشن کافی است' })
      : JSON.stringify({
          title: 'ترفند تست', summary: 'خلاصهٔ تست', practicalTip: 'نکتهٔ عملی',
          steps: ['گام یک'], tools: ['AvalAI'], links: [], category: 'هوش مصنوعی',
          tags: ['تست'], nextAction: 'اجرا کن', confidence: 0.9,
        });
    return {
      ok: true, status: 200,
      json: async () => ({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    };
  };
}

test('مدیریت LLM در پنل: پروفایل، کلید رمزگذاری‌شده، فعال‌سازی، تست و تحلیل', async () => {
  const calls = [];
  await withServer({}, fakeLlmFetch(calls), async (base, dataFile) => {
    let res = await fetch(base + '/api/llm/settings');
    let data = await res.json();
    assert.equal(res.status, 200);
    assert.ok(data.presets.some(p => p.id === 'avalai'));
    assert.equal(data.effective.source, 'offline');

    res = await fetch(base + '/api/llm/profiles', json('POST', {
      provider: 'avalai', name: 'AvalAI من', apiKey: 'secret-test-key', activate: true,
    }));
    data = await res.json();
    assert.equal(res.status, 201);
    assert.equal(data.profiles[0].hasApiKey, true);
    assert.equal(data.profiles[0].active, true);
    assert.equal(data.effective.source, 'panel');
    assert.ok(!JSON.stringify(data).includes('secret-test-key'));
    assert.ok(!fs.readFileSync(dataFile, 'utf8').includes('secret-test-key'));
    const avalaiId = data.profileId;

    res = await fetch(`${base}/api/llm/profiles/${avalaiId}/test`, json('POST'));
    data = await res.json();
    assert.equal(data.result.ok, true);
    assert.equal(data.profiles[0].lastTest.ok, true);
    assert.ok(calls.some(c => c.url === 'https://api.avalai.ir/v1/models'
      && c.opts.headers.Authorization === 'Bearer secret-test-key'));

    res = await fetch(base + '/api/items', json('POST', {
      sourceUrl: 'https://www.instagram.com/reel/LLMTEST/',
      caption: 'معرفی ابزار AvalAI با لینک https://example.com و مراحل کامل استفاده از آن در پروژه',
    }));
    data = await res.json();
    assert.equal(res.status, 201);
    assert.equal(data.item.analysis.mode, 'llm');
    assert.equal(data.item.analysis.model, 'deepseek-flash');

    // ویرایش بدون کلید، کلید قبلی را نگه می‌دارد.
    res = await fetch(`${base}/api/llm/profiles/${avalaiId}`, json('PATCH', {
      provider: 'avalai', name: 'AvalAI ویرایش‌شده', baseUrl: 'https://api.avalai.ir/v1',
      model: 'deepseek-flash', apiKey: '',
    }));
    data = await res.json();
    assert.equal(data.profiles[0].name, 'AvalAI ویرایش‌شده');
    assert.equal(data.profiles[0].hasApiKey, true);

    // برگشت به env و حذف پروفایل
    res = await fetch(base + '/api/llm/active', json('POST', { profileId: null }));
    data = await res.json();
    assert.equal(data.effective.source, 'offline');
    res = await fetch(`${base}/api/llm/profiles/${avalaiId}`, { method: 'DELETE' });
    data = await res.json();
    assert.equal(data.profiles.length, 0);
  });
});

test('پروفایل پنل بر env اولویت دارد و reset دمو آن را پاک نمی‌کند', async () => {
  const calls = [];
  await withServer({
    LLM_BASE_URL: 'https://env.example/v1', LLM_API_KEY: 'env-key', LLM_MODEL: 'env-model',
  }, fakeLlmFetch(calls), async base => {
    let res = await fetch(base + '/api/llm/settings');
    let data = await res.json();
    assert.equal(data.effective.source, 'env');
    assert.equal(data.env.hasApiKey, true);
    assert.ok(!JSON.stringify(data).includes('env-key'));

    res = await fetch(base + '/api/llm/profiles', json('POST', {
      provider: 'groq', name: 'Groq', apiKey: 'groq-test-key', activate: true,
    }));
    data = await res.json();
    assert.equal(data.effective.source, 'panel');
    assert.equal(data.effective.model, 'openai/gpt-oss-120b');

    res = await fetch(base + '/api/reset', json('POST', { seed: false }));
    assert.equal(res.status, 200);
    res = await fetch(base + '/api/llm/settings');
    data = await res.json();
    assert.equal(data.profiles.length, 1);
    assert.equal(data.effective.source, 'panel');
  });
});

test('تست اتصال مدل ناموجود و آدرس نامعتبر را شفاف گزارش می‌کند', async () => {
  const result = await testLlmConnection(
    { baseUrl: 'https://api.avalai.ir/v1', model: 'missing-model', apiKey: 'x' },
    fakeLlmFetch([]));
  assert.equal(result.ok, false);
  assert.ok(result.message.includes('پیدا نشد'));
  await assert.rejects(
    () => testLlmConnection({ baseUrl: 'not-a-url', model: 'x' }, fakeLlmFetch([])),
    /معتبر نیست/);
});
