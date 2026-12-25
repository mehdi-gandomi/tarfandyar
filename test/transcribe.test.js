'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');
const { createAnalyzeAndSave } = require('../src/analyze-item');
const { assessOffline, transcribeConfig, transcribeFile } = require('../src/transcribe');
const { confirmationText } = require('../src/telegram');

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-tr-'));
  return { store: new Store(path.join(dir, 'db.json'), { seed: false }), dir };
}

const RICH_CAPTION = 'برای صف کارهای پس‌زمینه از BullMQ و Redis استفاده کن. مراحل: ۱) پکیج را با npm نصب کن ۲) یک worker جدا بساز ۳) برای هر job تلاش مجدد و backoff بگذار. مستندات: https://docs.bullmq.io و کد نمونه در گیت‌هاب هست. این روش جلوی خوابیدن سرور اصلی زیر بار کارهای سنگین را می‌گیرد و مقیاس‌پذیر است.';

test('دروازهٔ کفایت متن: کپشن کافی ← دانلود و رونویسی صدا زده نمی‌شود', async () => {
  const { store } = tmpStore();
  const { item } = store.createItem({
    sourceType: 'instagram', sourceUrl: 'https://www.instagram.com/reel/ABC123/',
    mediaType: 'reel', caption: RICH_CAPTION,
  });
  let downloadCalls = 0, transcribeCalls = 0;
  const analyzeAndSave = createAnalyzeAndSave(store, {}, {
    fetchMediaFn: async () => { downloadCalls++; return { ok: true, file: '/tmp/x.mp4' }; },
    transcribeFn: async () => { transcribeCalls++; return { ok: true, status: 'transcribed', transcript: 'نباید صدا زده شود' }; },
  });
  const saved = await analyzeAndSave(item);
  assert.equal(downloadCalls, 0);
  assert.equal(transcribeCalls, 0);
  assert.equal(saved.transcriptStatus, 'skipped_caption_sufficient');
  assert.match(saved.transcriptReason, /کافی بودن کپشن/);
  assert.equal(saved.transcript, '');
  assert.match(confirmationText(saved, false), /رونویسی لازم نشد/);
});

test('دروازهٔ کفایت متن: کپشن ناکافی ← رونویسی با fetch جعلی و رسیدن متن به تحلیل', async () => {
  const { store, dir } = tmpStore();
  const mediaFile = path.join(dir, 'reel.mp4');
  fs.writeFileSync(mediaFile, 'fake-video-bytes');
  const { item } = store.createItem({
    sourceType: 'instagram', sourceUrl: 'https://www.instagram.com/reel/XYZ789/',
    mediaType: 'reel', caption: 'اینو ببین 😍🔥',
  });
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ text: 'ابزار اصلی این ترفند yt-dlp است؛ اول نصبش کن، بعد با دستور yt-dlp لینک ویدیو را دانلود کن و در آخر فایل را با ffmpeg برش بزن.' }) };
  };
  const env = { TRANSCRIBE_PROVIDER: 'groq', TRANSCRIBE_API_KEY: 'test-groq-key' };
  const analyzeAndSave = createAnalyzeAndSave(store, env, {
    fetchFn: fakeFetch,
    fetchMediaFn: async () => ({ ok: true, status: 'downloaded', file: mediaFile }),
  });
  const saved = await analyzeAndSave(item);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer test-groq-key');
  assert.equal(saved.transcriptStatus, 'transcribed');
  assert.match(saved.transcript, /yt-dlp/);
  // متن رونویسی‌شده به تحلیل رسیده است (ابزار از داخل ویدیو استخراج شده)
  assert.ok(JSON.stringify(saved.analysis).includes('yt-dlp'));
  assert.match(confirmationText(saved, false), /رونویسی شد/);
});

test('بدون ارائه‌دهنده: وضعیت شفاف، بدون جعل موفقیت و بدون دانلود', async () => {
  const { store } = tmpStore();
  const { item } = store.createItem({
    sourceType: 'instagram', sourceUrl: 'https://www.instagram.com/reel/NOPE42/',
    mediaType: 'reel', caption: 'فقط ببین',
  });
  let downloadCalls = 0;
  const analyzeAndSave = createAnalyzeAndSave(store, {}, {
    fetchMediaFn: async () => { downloadCalls++; return { ok: true, file: '/tmp/x.mp4' }; },
  });
  const saved = await analyzeAndSave(item);
  assert.equal(downloadCalls, 0);
  assert.equal(saved.transcriptStatus, 'needs_transcript_no_provider');
  assert.match(saved.transcriptReason, /TRANSCRIBE_PROVIDER/);
  assert.equal(saved.transcript, '');
  assert.ok(saved.analysis); // تحلیل متن موجود همچنان انجام شده
});

test('انویدیا بدون NVIDIA_ASR_URL ناقص است و کلید در خطا لو نمی‌رود', async () => {
  const cfg = transcribeConfig({ TRANSCRIBE_PROVIDER: 'nvidia', TRANSCRIBE_API_KEY: 'nv-secret-123' });
  assert.equal(cfg.configured, false);
  const r = await transcribeFile('/tmp/whatever.mp4',
    { TRANSCRIBE_PROVIDER: 'nvidia', TRANSCRIBE_API_KEY: 'nv-secret-123' },
    async () => { throw new Error('نباید صدا زده شود nv-secret-123'); });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'needs_transcript_no_provider');
  assert.ok(!r.message.includes('nv-secret-123'));
  assert.match(r.message, /NVIDIA_ASR_URL/);
});

test('هیوریستیک آفلاین: متن دایرکتِ دارای لینک و ابزار کافی است، کپشن خالی نیست', () => {
  const rich = assessOffline({ caption: '', rawText: '', links: [],
    leadMagnet: { dmText: 'لینک ابزار اینجاست https://example.com/tool و برای نصبش از npm استفاده کن؛ مراحل کامل داخل همان صفحه است و نیازی به دیدن ویدیو نیست چون همه‌چیز را همین‌جا نوشته‌ام تا راحت کپی کنی و اجرا بگیری.' } });
  assert.equal(rich.needsTranscript, false);
  const poor = assessOffline({ caption: '😍', rawText: '', links: [], leadMagnet: null });
  assert.equal(poor.needsTranscript, true);
});
