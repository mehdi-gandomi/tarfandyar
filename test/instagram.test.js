'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');
const { isSenderAllowed, replyEnabled, confirmationText } = require('../src/instagram');

async function withServer(env, opts, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-ig-'));
  const { server } = createApp({
    env: { SEED_DEMO: '0', ...env },
    dataFile: path.join(dir, 'db.json'),
    logger: { log() {} },
    ...opts,
  });
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try { await fn(base); } finally { server.close(); }
}
const post = body => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const reelWebhook = (senderId, mid = 'm1', url = 'https://www.instagram.com/reel/IGTEST1/') => ({
  entry: [{ messaging: [
    { sender: { id: senderId }, message: { mid, attachments: [
      { type: 'ig_reel', payload: { url, id: 'media-' + url.split('/').filter(Boolean).pop(), title: 'ترفند صف با Redis #nodejs' } },
    ] } },
  ] }],
});

test('جواب تأییدی دایرکت با fetch جعلی: URL و بدنهٔ درست، بدون افشای توکن در پاسخ', async () => {
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
  await withServer(
    { INSTAGRAM_ACCESS_TOKEN: 'test-token-not-real' },
    { fetchFn },
    async base => {
      let res = await fetch(base + '/webhooks/instagram', post(reelWebhook('111222')));
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.results[0].duplicate, false);
      assert.deepEqual(body.results[0].reply, { sent: true });
      assert.ok(!JSON.stringify(body).includes('test-token-not-real'));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://graph.instagram.com/v25.0/me/messages');
      assert.equal(calls[0].init.method, 'POST');
      assert.equal(calls[0].init.headers.Authorization, 'Bearer test-token-not-real');
      const sent = JSON.parse(calls[0].init.body);
      assert.equal(sent.recipient.id, '111222');
      assert.ok(sent.message.text.includes('ثبت شد'));
      assert.ok(sent.message.text.includes('دسته:'));
      // ارسال دوبارهٔ همان ریل: تکراری است و جوابش هم همین را می‌گوید
      res = await fetch(base + '/webhooks/instagram', post(reelWebhook('111222', 'm2')));
      const dup = await res.json();
      assert.equal(dup.results[0].duplicate, true);
      assert.equal(calls.length, 2);
      assert.ok(JSON.parse(calls[1].init.body).message.text.includes('قبلاً'));
    });
});

test('خاموش بودن جواب: INSTAGRAM_REPLY_ENABLED=0 یا نبود توکن، آیتم باز هم ثبت می‌شود', async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return { ok: true, status: 200 }; };
  await withServer(
    { INSTAGRAM_ACCESS_TOKEN: 'test-token-not-real', INSTAGRAM_REPLY_ENABLED: '0' },
    { fetchFn },
    async base => {
      const res = await fetch(base + '/webhooks/instagram', post(reelWebhook('111222')));
      const body = await res.json();
      assert.equal(body.results[0].reply.sent, false);
      assert.equal(body.results[0].reply.skipped, true);
      assert.equal(calls, 0);
      const stats = await (await fetch(base + '/api/stats')).json();
      assert.equal(stats.stats.total, 1);
    });
  assert.equal(replyEnabled({}), false);
  assert.equal(replyEnabled({ INSTAGRAM_ACCESS_TOKEN: 'x' }), true);
  assert.equal(replyEnabled({ INSTAGRAM_ACCESS_TOKEN: 'x', INSTAGRAM_REPLY_ENABLED: 'off' }), false);
});

test('خطای ارسال جواب، وبهوک و آیتم را خراب نمی‌کند', async () => {
  const fetchFn = async () => { throw new Error('network down'); };
  await withServer(
    { INSTAGRAM_ACCESS_TOKEN: 'test-token-not-real' },
    { fetchFn },
    async base => {
      const res = await fetch(base + '/webhooks/instagram', post(reelWebhook('111222')));
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.results[0].reply.sent, false);
      assert.ok(body.results[0].reply.error.includes('network down'));
      const stats = await (await fetch(base + '/api/stats')).json();
      assert.equal(stats.stats.total, 1);
    });
  // خطای HTTP از متا هم همین‌طور
  await withServer(
    { INSTAGRAM_ACCESS_TOKEN: 'test-token-not-real' },
    { fetchFn: async () => ({ ok: false, status: 400 }) },
    async base => {
      const res = await fetch(base + '/webhooks/instagram', post(reelWebhook('111222')));
      assert.equal(res.status, 200);
      assert.equal((await res.json()).results[0].reply.error, 'HTTP 400');
    });
});

test('allowlist فرستنده: فقط IGSID مجاز پردازش می‌شود و is_echo نادیده گرفته می‌شود', async () => {
  await withServer(
    { INSTAGRAM_ALLOWED_SENDER_IDS: '111222, 333444' },
    {},
    async base => {
      // فرستندهٔ غریبه: ignored و هیچ آیتمی ساخته نمی‌شود
      let res = await fetch(base + '/webhooks/instagram',
        post(reelWebhook('999000', 'mx', 'https://www.instagram.com/reel/STRANGER/')));
      let body = await res.json();
      assert.deepEqual(body.results, [{ ignored: true, reason: 'sender_not_allowed' }]);
      // پیام echo از خود پیج: اصلاً وارد نمی‌شود
      res = await fetch(base + '/webhooks/instagram', post({ entry: [{ messaging: [
        { sender: { id: '111222' }, message: { mid: 'e1', is_echo: true, text: 'ثبت شد' } },
      ] }] }));
      body = await res.json();
      assert.deepEqual(body.results, []);
      // فرستندهٔ مجاز (خود مهدی): پردازش می‌شود
      res = await fetch(base + '/webhooks/instagram', post(reelWebhook('111222')));
      body = await res.json();
      assert.equal(body.results[0].duplicate, false);
      const stats = await (await fetch(base + '/api/stats')).json();
      assert.equal(stats.stats.total, 1);
      // وضعیت، آخرین IGSID را برای پیدا کردن شناسه نشان می‌دهد
      const status = await (await fetch(base + '/api/status')).json();
      assert.equal(status.instagram.allowlistConfigured, true);
      assert.equal(status.instagram.allowedSenderCount, 2);
      assert.equal(status.instagram.lastSenderId, '111222');
    });
  // بدون allowlist رفتار قبلی حفظ می‌شود: همه مجازند
  assert.equal(isSenderAllowed({}, 'anyone'), true);
  assert.equal(isSenderAllowed({ INSTAGRAM_ALLOWED_SENDER_IDS: '1,2' }, '2'), true);
  assert.equal(isSenderAllowed({ INSTAGRAM_ALLOWED_SENDER_IDS: '1,2' }, '3'), false);
  assert.ok(confirmationText({ title: 'تست', category: 'عمومی' }, true).includes('قبلاً'));
});
