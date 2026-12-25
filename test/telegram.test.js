'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');
const { createTelegramHandler, pollOnce, runPolling, isUserAllowed } = require('../src/telegram');
const { refreshInstagramToken, updateEnvText } = require('../src/instagram');

function fakeTelegramFetch(calls) {
  return async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 99 } }) };
  };
}
function makeApp(env, fetchFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-tg-'));
  return createApp({
    env: { SEED_DEMO: '0', TELEGRAM_BOT_TOKEN: 'test-token-not-real', ...env },
    dataFile: path.join(dir, 'db.json'),
    logger: { log() {} },
    fetchFn,
  });
}
const msg = (text, userId = 42, extra = {}) => ({
  update_id: Math.floor(Math.random() * 1e9),
  message: { message_id: 7, chat: { id: 1000 + userId }, from: { id: userId, username: 'mehdi' }, text, ...extra },
});
const sentTexts = calls => calls.filter(c => c.url.endsWith('/sendMessage')).map(c => c.body.text);

test('جواب تأییدی تلگرام: ثبت، دسته و نکتهٔ عملی؛ ارسال دوباره تکراری است و دکمهٔ پنل می‌آید', async () => {
  const calls = [];
  const app = makeApp({ PANEL_URL: 'https://panel.example.com' }, fakeTelegramFetch(calls));
  const text = 'https://www.instagram.com/reel/TGTEST1/ صف با BullMQ و Redis #nodejs نکته: اول Redis را بالا بیاور';
  const r1 = await app.handleTelegramUpdate(msg(text));
  assert.equal(r1.duplicate, false);
  assert.equal(r1.reply.sent, true);
  assert.ok(sentTexts(calls)[0].includes('ثبت شد'));
  assert.ok(sentTexts(calls)[0].includes('دسته:'));
  assert.ok(sentTexts(calls)[0].includes('نکتهٔ عملی:'));
  const sendCall = calls.find(c => c.url.endsWith('/sendMessage'));
  assert.equal(sendCall.body.reply_markup.inline_keyboard[0][0].url, 'https://panel.example.com');
  assert.ok(!JSON.stringify(calls).includes('test-token-not-real') || sendCall.url.includes('bottest-token-not-real'));
  // همان لینک دوباره (حتی با کوئری ردیابی) تکراری شناخته می‌شود
  const r2 = await app.handleTelegramUpdate(msg('https://instagram.com/reel/TGTEST1?utm_source=share'));
  assert.equal(r2.duplicate, true);
  assert.ok(sentTexts(calls)[1].includes('قبلاً'));
  assert.equal(app.store.stats().total, 1);
});

test('دستورهای بات: /start /help /id /stats /latest /search و دستور ناشناخته', async () => {
  const calls = [];
  const app = makeApp({}, fakeTelegramFetch(calls));
  await app.handleTelegramUpdate(msg('ترفند صف با Redis و BullMQ'));
  for (const cmd of ['/start', '/help', '/id', '/stats', '/latest', '/search redis', '/search', '/unknown']) {
    const r = await app.handleTelegramUpdate(msg(cmd));
    assert.equal(r.ok, true, cmd);
    assert.equal(r.reply.sent, true, cmd);
  }
  const texts = sentTexts(calls);
  assert.ok(texts.some(t => t.includes('لینک پست یا ریل')));
  assert.ok(texts.some(t => t.includes('شناسهٔ عددی تو: 42')));
  assert.ok(texts.some(t => t.includes('کل آیتم‌ها: 1')));
  assert.ok(texts.some(t => t.includes('پنج آیتم آخر')));
  assert.ok(texts.some(t => t.includes('نتیجهٔ جستجوی')));
  // دستورها آیتم نمی‌سازند
  assert.equal(app.store.stats().total, 1);
});

test('allowlist تلگرام: /id برای همه، بقیه فقط برای مجازها', async () => {
  const calls = [];
  const app = makeApp({ TELEGRAM_ALLOWED_USER_IDS: '42' }, fakeTelegramFetch(calls));
  const stranger = await app.handleTelegramUpdate(msg('https://www.instagram.com/reel/STRANGER/', 999));
  assert.deepEqual(
    { ignored: stranger.ignored, reason: stranger.reason },
    { ignored: true, reason: 'user_not_allowed' });
  const idReply = await app.handleTelegramUpdate(msg('/id', 999));
  assert.equal(idReply.reply.sent, true);
  assert.ok(sentTexts(calls).some(t => t.includes('شناسهٔ عددی تو: 999')));
  const mine = await app.handleTelegramUpdate(msg('ترفند خودم با Docker'));
  assert.equal(mine.duplicate, false);
  assert.equal(app.store.stats().total, 1);
  assert.equal(isUserAllowed({}, 'anyone'), true);
  assert.equal(isUserAllowed({ TELEGRAM_ALLOWED_USER_IDS: '1,2' }, 2), true);
  assert.equal(isUserAllowed({ TELEGRAM_ALLOWED_USER_IDS: '1,2' }, 3), false);
});

test('مدیا با کپشن و فوروارد دایرکت: آیتم ساخته می‌شود و دانلود فایل جعل نمی‌شود', async () => {
  const calls = [];
  const app = makeApp({}, fakeTelegramFetch(calls));
  const photo = await app.handleTelegramUpdate({
    update_id: 1,
    message: { message_id: 8, chat: { id: 1042 }, from: { id: 42 },
      photo: [{ file_id: 'ph1' }], caption: 'اسلاید آموزشی فیگما #design' },
  });
  assert.equal(photo.duplicate, false);
  assert.ok(sentTexts(calls)[0].includes('خود فایل مدیا دانلود نمی‌شود'));
  assert.equal(app.store.getItem(photo.id).mediaType, 'photo');
  const dm = await app.handleTelegramUpdate({
    update_id: 2,
    message: { message_id: 9, chat: { id: 1042 }, from: { id: 42 },
      forward_origin: { type: 'user', sender_user: { username: 'somepage' } },
      text: 'فایل آموزش اینجاست https://example.com/guide.pdf' },
  });
  const dmItem = app.store.getItem(dm.id);
  assert.equal(dmItem.sourceType, 'dm');
  assert.ok(dmItem.leadMagnet.links.includes('https://example.com/guide.pdf'));
});

test('اشتراک منطق webhook و polling: pollOnce همان handler را صدا می‌زند و offset جلو می‌رود', async () => {
  const calls = [];
  const app = makeApp({}, fakeTelegramFetch(calls));
  const updates = [msg('ترفند polling با n8n'), msg('/stats')];
  updates[0].update_id = 500; updates[1].update_id = 501;
  const fetchFn = async (url, init) => {
    if (url.endsWith('/getUpdates')) {
      const body = JSON.parse(init.body);
      assert.equal(body.offset, 0);
      return { ok: true, status: 200, json: async () => ({ ok: true, result: updates }) };
    }
    return fakeTelegramFetch(calls)(url, init);
  };
  const r = await pollOnce({ env: { TELEGRAM_BOT_TOKEN: 'test-token-not-real' },
    fetchFn, handleUpdate: app.handleTelegramUpdate, offset: 0, timeoutSec: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.processed, 2);
  assert.equal(r.nextOffset, 502);
  assert.equal(app.store.stats().total, 1);
  assert.ok(sentTexts(calls).some(t => t.includes('ثبت شد')));
  // خطای 409 یعنی webhook فعال است یا نمونهٔ دیگری در حال polling است
  const conflict = await pollOnce({ env: { TELEGRAM_BOT_TOKEN: 'test-token-not-real' },
    fetchFn: async () => ({ ok: false, status: 409,
      json: async () => ({ ok: false, description: 'Conflict: terminated by other getUpdates request' }) }),
    handleUpdate: app.handleTelegramUpdate, offset: 502, timeoutSec: 0 });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
});

test('runPolling روی خطای شبکه مکث و تلاش مجدد می‌کند و با signal تمیز می‌ایستد', async () => {
  let attempts = 0;
  const controller = new AbortController();
  const fetchFn = async () => {
    attempts++;
    if (attempts < 3) throw new Error('network down');
    controller.abort();
    return { ok: true, status: 200, json: async () => ({ ok: true, result: [] }) };
  };
  const r = await runPolling({ env: { TELEGRAM_BOT_TOKEN: 'test-token-not-real' }, fetchFn,
    handleUpdate: async () => {}, logger: { log() {} }, signal: controller.signal,
    timeoutSec: 0, sleepFn: async () => {} });
  assert.equal(r.ok, true);
  assert.equal(r.stopped, true);
  assert.equal(attempts, 3);
});

test('تمدید توکن اینستا با fetch جعلی: endpoint رسمی، بدون افشای توکن در خطا', async () => {
  const calls = [];
  const ok = await refreshInstagramToken({
    env: { INSTAGRAM_ACCESS_TOKEN: 'old-token-not-real' },
    fetchFn: async url => { calls.push(url);
      return { ok: true, status: 200,
        json: async () => ({ access_token: 'new-token-not-real', token_type: 'bearer', expires_in: 5184000 }) }; },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.expiresIn, 5184000);
  assert.ok(calls[0].startsWith('https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token='));
  const bad = await refreshInstagramToken({
    env: { INSTAGRAM_ACCESS_TOKEN: 'old-token-not-real' },
    fetchFn: async () => { throw new Error('failed for old-token-not-real'); },
  });
  assert.equal(bad.ok, false);
  assert.ok(!bad.error.includes('old-token-not-real'));
  assert.equal((await refreshInstagramToken({ env: {} })).skipped, true);
  // نوشتن توکن تازه در .env بدون خراب‌کردن بقیهٔ خط‌ها
  const updated = updateEnvText('PORT=4173\n# INSTAGRAM_ACCESS_TOKEN=\nX=1\n',
    'INSTAGRAM_ACCESS_TOKEN', 'new-token-not-real');
  assert.ok(updated.includes('INSTAGRAM_ACCESS_TOKEN=new-token-not-real'));
  assert.ok(updated.includes('PORT=4173') && updated.includes('X=1'));
});
