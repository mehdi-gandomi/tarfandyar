'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');

async function withServer(env, fetchFn, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-manual-'));
  const { server } = createApp({ env: { SEED_DEMO: '0', ...env }, dataFile: path.join(dir, 'db.json'), fetchFn });
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try { await fn(base, dir); } finally { server.close(); }
}
const json = (method, body) => ({
  method, headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

test('لینک منبع ذخیره و برگردانده می‌شود؛ ویرایش دستی دسته قفل است و از صف بررسی خارج می‌کند', async () => {
  await withServer({}, undefined, async base => {
    // کپشن کوتاه روی ریل: رونویسی لازم ولی ارائه‌دهنده نیست => صف بررسی
    let res = await fetch(base + '/api/items', json('POST', {
      sourceUrl: 'https://www.instagram.com/reel/MANUAL1/', caption: 'ببینش',
    }));
    assert.equal(res.status, 201);
    const created = (await res.json()).item;
    assert.equal(created.sourceUrl, 'https://www.instagram.com/reel/MANUAL1/');
    assert.equal(created.transcriptStatus, 'needs_transcript_no_provider');

    res = await fetch(base + '/api/items?review=1');
    let list = (await res.json()).items;
    assert.equal(list.length, 1);
    assert.equal(list[0].needsReview, true);
    assert.equal(list[0].sourceUrl, 'https://www.instagram.com/reel/MANUAL1/');

    // ست دستی دسته (سفارشی) + عنوان + تگ + وضعیت
    res = await fetch(`${base}/api/items/${created.id}`, json('PATCH', {
      title: 'عنوان دستی من', category: 'دستهٔ سفارشی من', tags: ['تگ۱', 'تگ۲'], status: 'read',
    }));
    const edited = (await res.json()).item;
    assert.equal(edited.category, 'دستهٔ سفارشی من');
    assert.equal(edited.categoryManual, true);
    assert.equal(edited.title, 'عنوان دستی من');
    assert.deepEqual(edited.tags, ['تگ۱', 'تگ۲']);
    assert.equal(edited.needsReview, false);

    // از صف بررسی خارج شد
    res = await fetch(base + '/api/items?review=1');
    assert.equal((await res.json()).items.length, 0);

    // تحلیل دستی (آفلاین، چون LLM تنظیم نیست) دستهٔ دستی را بازنویسی نمی‌کند
    res = await fetch(`${base}/api/items/${created.id}/reanalyze`, json('POST', {}));
    const re = await res.json();
    assert.equal(re.ok, true);
    assert.match(re.message, /آفلاین/);
    assert.equal(re.item.category, 'دستهٔ سفارشی من');
    assert.equal(re.item.categoryManual, true);

    // فقط با بازنویسی صریح عوض می‌شود
    res = await fetch(`${base}/api/items/${created.id}/reanalyze`, json('POST', { overwriteManualCategory: true }));
    const re2 = (await res.json()).item;
    assert.notEqual(re2.category, 'دستهٔ سفارشی من');
    assert.equal(re2.categoryManual, false);
  });
});

test('رونویسی اجباری با fetch جعلی حتی وقتی کپشن کافی بود؛ رد رونویسی هم کار می‌کند', async () => {
  const calls = [];
  const fakeFetch = async url => {
    calls.push(url);
    return { ok: true, status: 200, json: async () => ({ text: 'متن داخل ویدیو: ابزار اصلی yt-dlp است و مراحلش در ویدیو گفته شد.' }) };
  };
  await withServer({ TRANSCRIBE_PROVIDER: 'groq', TRANSCRIBE_API_KEY: 'test-key' }, fakeFetch, async (base, dir) => {
    const rich = 'برای صف کارها از BullMQ و Redis استفاده کن. ۱) نصب با npm ۲) worker جدا ۳) backoff برای تلاش مجدد. مستندات https://docs.bullmq.io و توضیح کامل مقیاس‌پذیری و جلوگیری از خوابیدن سرور اصلی زیر بار.';
    let res = await fetch(base + '/api/items', json('POST', {
      sourceUrl: 'https://www.instagram.com/reel/FORCE42/', caption: rich,
    }));
    const item = (await res.json()).item;
    assert.equal(item.transcriptStatus, 'skipped_caption_sufficient');
    assert.equal(calls.length, 0);

    // فایل مدیا از قبل دانلودشده فرض می‌شود
    const mediaDir = path.join(dir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(path.join(mediaDir, item.id + '.mp4'), 'fake-video');

    res = await fetch(`${base}/api/items/${item.id}/transcribe-force`, json('POST', {}));
    const forced = await res.json();
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /api\.groq\.com\/openai\/v1\/audio\/transcriptions/);
    assert.equal(forced.item.transcriptStatus, 'transcribed');
    assert.match(forced.item.transcriptReason, /اجباری دستی/);
    assert.match(forced.item.transcript, /yt-dlp/);

    // رد رونویسی
    res = await fetch(`${base}/api/items/${item.id}/transcribe-skip`, json('POST', {}));
    const skipped = await res.json();
    assert.equal(skipped.item.transcriptStatus, 'skipped_by_user');
    assert.equal(skipped.item.needsReview, false);
  });
});

test('رونویسی اجباری بدون ارائه‌دهنده پیام شفاف می‌دهد و موفقیت جعل نمی‌کند', async () => {
  await withServer({}, undefined, async base => {
    let res = await fetch(base + '/api/items', json('POST', {
      sourceUrl: 'https://www.instagram.com/reel/NOPROV1/', caption: 'کوتاه',
    }));
    const item = (await res.json()).item;
    res = await fetch(`${base}/api/items/${item.id}/transcribe-force`, json('POST', {}));
    assert.equal(res.status, 501);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.match(body.message, /TRANSCRIBE_PROVIDER/);
  });
});
