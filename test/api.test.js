'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');

async function withServer(env, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-api-'));
  const { server } = createApp({ env: { SEED_DEMO: '0', ...env }, dataFile: path.join(dir, 'db.json') });
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try { await fn(base); } finally { server.close(); }
}
const json = (method, body, headers = {}) => ({
  method, headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});

test('CRUD API، تحلیل خودکار، بلاگ و خروجی Markdown', async () => {
  await withServer({}, async base => {
    let res = await fetch(base + '/api/health');
    assert.equal(res.status, 200);
    res = await fetch(base + '/api/items', json('POST', {
      sourceUrl: 'https://www.instagram.com/reel/TEST123/',
      caption: 'صف با BullMQ و Redis #nodejs',
      transcript: 'اول Redis را بالا بیاور. بعد worker جدا تعریف کن.',
    }));
    assert.equal(res.status, 201);
    const created = await res.json();
    assert.equal(created.item.analysis.mode, 'offline');
    assert.equal(created.item.category, 'برنامه‌نویسی');
    // تکراری
    res = await fetch(base + '/api/items', json('POST', { sourceUrl: 'https://instagram.com/reel/TEST123?utm_source=x' }));
    assert.equal((await res.json()).duplicate, true);
    // lead-magnet
    res = await fetch(`${base}/api/items/${created.item.id}/lead-magnet`,
      json('POST', { keyword: 'صف', dmText: 'فایل: https://example.com/queue.pdf' }));
    const withDm = await res.json();
    assert.ok(withDm.item.links.includes('https://example.com/queue.pdf'));
    // پیش‌نویس و خروجی
    res = await fetch(base + '/api/drafts', json('POST', { itemIds: [created.item.id] }));
    assert.equal(res.status, 201);
    const draft = (await res.json()).draft;
    res = await fetch(`${base}/api/drafts/${draft.id}/export.md`);
    assert.equal(res.status, 200);
    assert.ok((await res.text()).includes('slug:'));
    res = await fetch(`${base}/api/drafts/${draft.id}`, json('PATCH', { status: 'published' }));
    assert.equal((await res.json()).draft.status, 'published');
    res = await fetch(base + '/api/items?publishStatus=published');
    assert.equal((await res.json()).items.length, 1);
    // حذف
    res = await fetch(base + '/api/items/' + created.item.id, { method: 'DELETE' });
    assert.equal(res.status, 200);
  });
});

test('auth با ADMIN_TOKEN و سکرت وبهوک تلگرام و تأیید اینستا', async () => {
  await withServer({ ADMIN_TOKEN: 'secret-token', TELEGRAM_WEBHOOK_SECRET: 'tg-secret', TELEGRAM_ALLOW_ALL: '1', INSTAGRAM_VERIFY_TOKEN: 'ig-verify' }, async base => {
    let res = await fetch(base + '/api/items');
    assert.equal(res.status, 401);
    res = await fetch(base + '/api/items', { headers: { Authorization: 'Bearer secret-token' } });
    assert.equal(res.status, 200);
    res = await fetch(base + '/webhooks/telegram', json('POST', { message: { message_id: 1, chat: { id: 1 }, text: 'سلام ترفند' } }));
    assert.equal(res.status, 401);
    res = await fetch(base + '/webhooks/telegram',
      json('POST', { message: { message_id: 1, chat: { id: 1 }, text: 'ترفند تست تلگرام' } }, { 'x-telegram-bot-api-secret-token': 'tg-secret' }));
    assert.equal(res.status, 200);
    res = await fetch(base + '/webhooks/instagram?hub.mode=subscribe&hub.verify_token=ig-verify&hub.challenge=CH123');
    assert.equal(await res.text(), 'CH123');
    res = await fetch(base + '/webhooks/instagram?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=CH123');
    assert.equal(res.status, 403);
    res = await fetch(base + '/webhooks/instagram', json('POST', { entry: [{ messaging: [
      { sender: { id: '1' }, message: { mid: 'x1', attachments: [{ type: 'ig_reel', payload: { url: 'https://www.instagram.com/reel/HOOK1/', title: 'ریل وبهوک' } }] } },
    ] }] }));
    assert.equal(res.status, 200);
    res = await fetch(base + '/api/stats', { headers: { Authorization: 'Bearer secret-token' } });
    assert.equal((await res.json()).stats.total, 2);
  });
});
