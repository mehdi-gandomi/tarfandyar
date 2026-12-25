'use strict';
/** تست شبیه‌سازی‌شدهٔ واج‌لبز با fetch جعلی — بدون کلید واقعی و بدون شبکه.
 * تست زنده با کلید واقعی هنوز انجام نشده است. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { transcribeConfig, transcribeFile, vajlabsUseAsync } = require('../src/transcribe');

const KEY = 'vajlabs-test-key-123';

function tmpMedia(bytes = 'fake-audio-bytes') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-vajlabs-'));
  const file = path.join(dir, 'reel.mp4');
  fs.writeFileSync(file, bytes);
  return file;
}

function jsonRes(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('واج‌لبز بدون VAJLABS_API_KEY تنظیم نیست و موفقیت جعل نمی‌شود', async () => {
  const cfg = transcribeConfig({ TRANSCRIBE_PROVIDER: 'vajlabs' });
  assert.equal(cfg.provider, 'vajlabs');
  assert.equal(cfg.configured, false);
  // کلید عمومی رونویسی جای کلید واج‌لبز را نمی‌گیرد
  assert.equal(transcribeConfig({ TRANSCRIBE_PROVIDER: 'vajlabs', TRANSCRIBE_API_KEY: 'x' }).configured, false);
  const r = await transcribeFile(tmpMedia(), { TRANSCRIBE_PROVIDER: 'vajlabs' },
    async () => { throw new Error('نباید صدا زده شود'); });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'needs_transcript_no_provider');
  assert.match(r.message, /VAJLABS_API_KEY/);
});

test('شور Sync: درخواست multipart با مدل و هدر Authorization؛ کلید در نتیجه نیست', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    return jsonRes(200, {
      id: 'sync-1', model: 'shur-sync-stt', audio_duration_ms: 8200,
      text: 'ابزار اصلی این ترفند داکر است و دوازده قدم دارد.',
      tokens: [{ text: 'داکر', start_ms: 1000, end_ms: 1400, confidence: 0.97 }],
    });
  };
  const env = { TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY };
  const r = await transcribeFile(tmpMedia(), env, fakeFetch);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.vajlabs.ir/v1/transcriptions/sync');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].opts.body.get('model'), 'shur-sync-stt');
  assert.ok(calls[0].opts.body.get('file'));
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'vajlabs');
  assert.equal(r.model, 'shur-sync-stt');
  assert.match(r.transcript, /داکر/);
  assert.equal(r.audioSeconds, 8.2);
  assert.equal(r.words[0].text, 'داکر');
  assert.equal(r.words[0].start, 1);
  assert.ok(!JSON.stringify(r).includes(KEY));
});

test('ماهور Async: آپلود + ساخت کار با context/language_hints + polling تا completed', async () => {
  const calls = [];
  let polls = 0;
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('/files')) return jsonRes(200, { id: 'file-1' });
    if (url.endsWith('/transcriptions') && opts.method === 'POST') return jsonRes(200, { id: 'job-1', status: 'queued' });
    if (url.endsWith('/transcriptions/job-1')) {
      polls++;
      if (polls === 1) return jsonRes(200, { id: 'job-1', status: 'processing' });
      return jsonRes(200, {
        id: 'job-1', status: 'completed', model: 'mahur-async-stt',
        transcript: { text: 'متن کامل ریل بلند با اسم ابزار گیت‌هاب.', language: 'fa', segments: [{ text: 'متن کامل', start_ms: 0, end_ms: 900 }] },
      });
    }
    throw new Error('URL غیرمنتظره: ' + url);
  };
  const env = {
    TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY,
    VAJLABS_MODE: 'async', VAJLABS_POLL_INTERVAL_MS: '250',
  };
  const r = await transcribeFile(tmpMedia(), env, fakeFetch, {
    contextTitle: 'ترفند گیت‌هاب', contextCaption: 'کپشن: ابزارها GitHub و Docker هستند',
  });
  assert.equal(r.ok, true);
  assert.equal(r.model, 'mahur-async-stt');
  assert.match(r.transcript, /گیت‌هاب/);
  assert.equal(r.providerJobId, 'job-1');
  assert.equal(polls, 2);
  const create = calls.find((c) => c.url.endsWith('/transcriptions') && c.opts.method === 'POST');
  const payload = JSON.parse(create.opts.body);
  assert.equal(payload.file_id, 'file-1');
  assert.equal(payload.model, 'mahur-async-stt');
  assert.deepEqual(payload.language_hints, ['fa', 'en']);
  assert.match(payload.context, /GitHub/);
  assert.match(payload.context, /ترفند گیت‌هاب/);
  for (const c of calls) assert.equal(c.opts.headers.Authorization, `Bearer ${KEY}`);
  assert.ok(!JSON.stringify(r).includes(KEY));
});

test('ماهور Async: کار failed خطای شفاف می‌دهد و POST تکرار نمی‌شود', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, method: opts.method });
    if (url.endsWith('/files')) return jsonRes(200, { id: 'file-2' });
    if (opts.method === 'POST') return jsonRes(200, { id: 'job-2', status: 'queued' });
    return jsonRes(200, { id: 'job-2', status: 'failed', error: { code: 'unsupported_media_type', message: 'فرمت پشتیبانی نمی‌شود' } });
  };
  const env = { TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY, VAJLABS_MODE: 'async' };
  const r = await transcribeFile(tmpMedia(), env, fakeFetch);
  assert.equal(r.ok, false);
  assert.equal(r.status, 'transcribe_failed');
  assert.match(r.message, /unsupported_media_type/);
  assert.equal(r.providerJobId, 'job-2');
  assert.equal(calls.filter((c) => c.method === 'POST').length, 2); // آپلود + ساخت کار، بدون retry
  assert.ok(!r.message.includes(KEY));
});

test('خطای HTTP 401/402: کد خطا در پیام هست ولی کلید لو نمی‌رود', async () => {
  for (const [status, code] of [[401, 'unauthenticated'], [402, 'insufficient_credits']]) {
    const fakeFetch = async () => jsonRes(status, {
      error: { code, message: `مشکل حساب برای کلید ${KEY}`, request_id: 'req-1' },
    });
    const env = { TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY };
    const r = await transcribeFile(tmpMedia(), env, fakeFetch);
    assert.equal(r.ok, false);
    assert.equal(r.status, 'transcribe_failed');
    assert.match(r.message, new RegExp(`HTTP ${status}`));
    assert.match(r.message, new RegExp(code));
    assert.ok(!r.message.includes(KEY), `کلید در پیام خطای ${status} لو رفت`);
  }
});

test('حالت auto: مدت بلند یا فایل بزرگ خودکار ماهور Async می‌شود، ویس کوتاه شور می‌ماند', async () => {
  const cfg = transcribeConfig({ TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY });
  const small = tmpMedia();
  assert.equal(vajlabsUseAsync(cfg, small, {}), false);
  assert.equal(vajlabsUseAsync(cfg, small, { durationSeconds: 180 }), true);
  const big = tmpMedia();
  fs.truncateSync(big, 25 * 1024 * 1024);
  assert.equal(vajlabsUseAsync(cfg, big, {}), true);
  // انتخاب صریح مدل/حالت بر auto غلبه می‌کند
  const syncCfg = transcribeConfig({ TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY, VAJLABS_MODE: 'sync' });
  assert.equal(vajlabsUseAsync(syncCfg, big, { durationSeconds: 180 }), false);
  const mahurCfg = transcribeConfig({ TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY, VAJLABS_MODEL: 'mahur-async-stt' });
  assert.equal(vajlabsUseAsync(mahurCfg, small, {}), true);

  // مسیر کامل با مدت بلند: اولین درخواست باید آپلود Async باشد نه شور Sync
  const urls = [];
  const fakeFetch = async (url, opts) => {
    urls.push(url);
    if (url.endsWith('/files')) return jsonRes(200, { id: 'file-3' });
    if (opts.method === 'POST') return jsonRes(200, { id: 'job-3', status: 'queued' });
    return jsonRes(200, { id: 'job-3', status: 'completed', transcript: { text: 'متن ریل بلند.', language: 'fa', segments: [] } });
  };
  const env = { TRANSCRIBE_PROVIDER: 'vajlabs', VAJLABS_API_KEY: KEY, VAJLABS_POLL_INTERVAL_MS: '250' };
  const r = await transcribeFile(small, env, fakeFetch, { durationSeconds: 180 });
  assert.equal(r.ok, true);
  assert.equal(r.model, 'mahur-async-stt');
  assert.ok(urls[0].endsWith('/files'));
  assert.ok(!urls.some((u) => u.includes('/transcriptions/sync')));
});
