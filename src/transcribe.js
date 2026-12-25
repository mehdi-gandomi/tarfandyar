'use strict';
/** دروازهٔ کفایت متن + لایهٔ رونویسی قابل تعویض.
 *
 * ترتیب همیشه این است: اول کپشن/متن موجود، رونویسی فقط اگر لازم شد.
 * بعضی ریل‌ها اسم ابزارها، لینک یا مراحل را در کپشن (یا متنی که کاربر خودش
 * از کامنت/دایرکت فرستاده) دارند؛ در آن صورت دانلود و رونویسی انجام نمی‌شود.
 * توجه: کامنت‌های پست دیگران از وبهوک رسمی اینستاگرام در دسترس نیست؛
 * فقط متنی که کاربر خودش بفرستد وارد این دروازه می‌شود.
 *
 * ارائه‌دهنده با env انتخاب می‌شود: TRANSCRIBE_PROVIDER = tinyasr|vajlabs|nvidia|groq|local|none
 * پیش‌فرض امن none است (در Docker، TinyASR محلی): بدون تنظیم، هیچ موفقیتی
 * جعل نمی‌شود و وضعیت «نیاز به رونویسی ولی ارائه‌دهنده تنظیم نیست» روی آیتم
 * ثبت می‌شود. واج‌لبز فقط گزینهٔ دومِ قابل انتخاب است و کلیدش فقط از
 * VAJLABS_API_KEY سمت سرور خوانده می‌شود؛ کلید در هیچ خطا/لاگی چاپ نمی‌شود. */
const fs = require('fs');
const path = require('path');
const { llmConfig, llmConfigured } = require('./llm');
const { fetchMedia, transcribe: transcribeLocal, run } = require('./media');

/** همهٔ متن‌های موجود آیتم، قبل از هر دانلود/رونویسی. */
function collectExistingText(item) {
  const parts = [
    ['کپشن', item.caption],
    ['متن دایرکت', item.leadMagnet && item.leadMagnet.dmText],
    ['یادداشت کاربر', item.note || item.userNote],
    ['متن کامنتِ فرستاده‌شده توسط کاربر', item.commentText],
    ['متن خام', item.rawText],
  ].filter(([, v]) => v && String(v).trim());
  return {
    text: parts.map(([, v]) => String(v).trim()).join('\n'),
    sources: parts.map(([k]) => k),
  };
}

const TOOL_HINT = /\b(github|npm|pip|docker|api|sdk|cli|app|tool|plugin|package|library|framework|vscode|chatgpt|claude|gemini|whisper|ffmpeg|yt-dlp|notion|figma|canva|zapier|make\.com|n8n)\b/i;

/** هیوریستیک آفلاین شفاف: طول متن + لینک/اسم ابزار/مراحل شماره‌دار. */
function assessOffline(item) {
  const { text, sources } = collectExistingText(item);
  const clean = text.replace(/#\S+/g, ' ').replace(/\s+/g, ' ').trim();
  const hasLink = /https?:\/\/\S+/.test(text) || (item.links || []).length > 0;
  const hasTool = TOOL_HINT.test(text) || /`[^`]{2,40}`/.test(text);
  const steps = (text.match(/(^|\n)\s*([0-9۰-۹]{1,2}[.)\-ـ]|مرحله|گام|قدم)\s/g) || []).length;
  const signals = [];
  if (hasLink) signals.push('لینک دارد');
  if (hasTool) signals.push('اسم ابزار/پکیج دارد');
  if (steps >= 2) signals.push('مراحل شماره‌دار دارد');
  const sufficient =
    clean.length >= 600 ||
    (clean.length >= 200 && signals.length >= 1) ||
    (clean.length >= 120 && steps >= 2) ||
    (hasLink && hasTool && clean.length >= 80);
  return {
    needsTranscript: !sufficient,
    method: 'offline',
    sources,
    signals,
    reason: sufficient
      ? `متن موجود (${sources.join(' + ') || 'بدون متن'}، ${clean.length} نویسه${signals.length ? '، ' + signals.join('، ') : ''}) برای استخراج ابزار/لینک/مراحل کافی است.`
      : `متن موجود کوتاه/ناقص است (${clean.length} نویسه${signals.length ? '، فقط: ' + signals.join('، ') : '، بدون لینک/اسم ابزار/مراحل'}) و اسم ابزارها یا مراحل احتمالاً داخل خود ویدیو است.`,
  };
}

/** اگر LLM تنظیم است، از خودش با خروجی ساخت‌یافته می‌پرسیم؛ خطا = هیوریستیک. */
async function assessSufficiency(item, env = process.env, fetchFn = fetch) {
  if (!llmConfigured(env)) return assessOffline(item);
  const { text, sources } = collectExistingText(item);
  if (!text.trim()) return { ...assessOffline(item), method: 'offline-empty' };
  const cfg = llmConfig(env);
  try {
    const res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model, temperature: 0,
        messages: [
          { role: 'system', content: 'فقط یک JSON معتبر برگردان: {"needsTranscript":true|false,"reason":"دلیل کوتاه فارسی"}. سؤال: آیا متن موجود (کپشن/دایرکت/یادداشت) به‌تنهایی برای استخراج اسم ابزارها، لینک‌ها و مراحل این ترفند کافی است، یا محتوای اصلی داخل ویدیو است و رونویسی لازم است؟ اگر اسم ابزارها/مراحل در متن آمده، needsTranscript=false.' },
          { role: 'user', content: text.slice(0, 6000) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const raw = data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
    const parsed = JSON.parse(String(raw).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim());
    if (typeof parsed.needsTranscript !== 'boolean') throw new Error('خروجی نامعتبر');
    return { needsTranscript: parsed.needsTranscript, method: 'llm', sources, signals: [], reason: String(parsed.reason || '').slice(0, 300) };
  } catch {
    return { ...assessOffline(item), method: 'offline-fallback' };
  }
}

function transcribeConfig(env = process.env) {
  const provider = String(env.TRANSCRIBE_PROVIDER || 'none').trim().toLowerCase();
  const vajlabsMode = String(env.VAJLABS_MODE || 'auto').trim().toLowerCase();
  const cfg = {
    provider: ['tinyasr', 'vajlabs', 'nvidia', 'groq', 'local', 'none'].includes(provider) ? provider : 'none',
    apiKey: env.TRANSCRIBE_API_KEY || '',
    baseUrl: String(env.TRANSCRIBE_BASE_URL || '').replace(/\/+$/, ''),
    model: env.TRANSCRIBE_MODEL || '',
    language: env.TRANSCRIBE_LANGUAGE || '',
    // واج‌لبز: کلید فقط از VAJLABS_API_KEY (نه TRANSCRIBE_API_KEY) خوانده می‌شود.
    vajlabsApiKey: env.VAJLABS_API_KEY || '',
    vajlabsMode: ['auto', 'sync', 'async'].includes(vajlabsMode) ? vajlabsMode : 'auto',
    vajlabsModel: String(env.VAJLABS_MODEL || '').trim(),
    vajlabsBaseUrl: String(env.VAJLABS_BASE_URL || 'https://api.vajlabs.ir/v1').replace(/\/+$/, ''),
    vajlabsPollIntervalMs: Math.max(250, Math.min(60000, Number(env.VAJLABS_POLL_INTERVAL_MS || 3000) || 3000)),
    vajlabsPollTimeoutMs: Math.max(1000, Math.min(3600000, Number(env.VAJLABS_POLL_TIMEOUT_MS || 600000) || 600000)),
    nvidiaAsrUrl: String(env.NVIDIA_ASR_URL || '').trim(),
    tinyasrBin: env.TINYASR_BIN || 'tarfandyar-tinyasr',
    tinyasrModel: env.TINYASR_MODEL || '',
    tinyasrModelEn: env.TINYASR_MODEL_EN || '',
    tinyasrVad: env.TINYASR_VAD || '',
    tinyasrThreads: Math.max(1, Math.min(16, Number(env.TINYASR_THREADS || 4) || 4)),
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
  };
  if (cfg.provider === 'groq') {
    cfg.baseUrl = cfg.baseUrl || 'https://api.groq.com/openai/v1';
    cfg.model = cfg.model || 'whisper-large-v3-turbo';
    cfg.language = cfg.language || 'fa';
  }
  if (cfg.provider === 'tinyasr') {
    cfg.language = cfg.language || 'fa';
    cfg.model = cfg.language === 'en' && cfg.tinyasrModelEn ? cfg.tinyasrModelEn : cfg.tinyasrModel;
  }
  if (cfg.provider === 'nvidia') {
    // endpoint میزبانی‌شدهٔ HTTP برای whisper-large-v3 از منبع رسمی قطعی نشد
    // (صفحهٔ رسمی مدل مسیر gRPC را نشان می‌دهد)؛ پس آدرس کامل از env می‌آید:
    // همان URL صفحهٔ مدل ASR در build.nvidia.com (مثلاً invocation مدل Parakeet).
    cfg.model = cfg.model || 'whisper-large-v3';
    cfg.language = cfg.language || 'en-US';
  }
  if (cfg.provider === 'vajlabs') {
    cfg.language = cfg.language || 'fa';
    // مدل نمایشی برای وضعیت پنل؛ مدل واقعی هر درخواست در نتیجه برمی‌گردد
    // (در حالت auto فایل بلند/بزرگ خودکار به ماهور Async می‌رود).
    cfg.model = cfg.vajlabsModel || (cfg.vajlabsMode === 'async' ? 'mahur-async-stt' : 'shur-sync-stt');
  }
  cfg.configured =
    cfg.provider === 'local' ||
    (cfg.provider === 'tinyasr' && !!cfg.model && !!cfg.tinyasrVad) ||
    (cfg.provider === 'vajlabs' && !!cfg.vajlabsApiKey) ||
    (cfg.provider === 'groq' && !!cfg.apiKey) ||
    (cfg.provider === 'nvidia' && !!cfg.apiKey && !!cfg.nvidiaAsrUrl);
  return cfg;
}

function sanitizeKey(cfg, text) {
  let out = String(text || '');
  if (cfg.apiKey) out = out.split(cfg.apiKey).join('<key>');
  if (cfg.vajlabsApiKey) out = out.split(cfg.vajlabsApiKey).join('<key>');
  return out;
}

/** TinyASR محلی: ffmpeg صدا را mono/16kHz می‌کند و CLI بومی مدل فارسی را اجرا می‌کند. */
async function transcribeWithTinyAsr(file, cfg, opts = {}) {
  const tmpWav = path.join(path.dirname(file), `.tinyasr-${process.pid}-${Date.now()}.wav`);
  try {
    const converted = await run(cfg.ffmpegPath, [
      '-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', tmpWav,
    ], 180000);
    if (converted.error === 'not_installed') {
      return { ok: false, status: 'tool_missing', provider: 'tinyasr', model: cfg.model,
        message: 'ffmpeg نصب نیست؛ TinyASR برای تبدیل صدا به WAV شانزده کیلوهرتز به ffmpeg نیاز دارد.' };
    }
    if (!converted.ok) {
      return { ok: false, status: 'transcribe_failed', provider: 'tinyasr', model: cfg.model,
        message: 'تبدیل صدا برای TinyASR ناموفق بود.', detail: String(converted.err || '').slice(-500) };
    }
    const args = [
      '--model', cfg.model, '--vad', cfg.tinyasrVad, '--wav', tmpWav,
      '--language', cfg.language || 'fa', '--threads', String(cfg.tinyasrThreads), '--beam', '4',
    ];
    if (opts.contextTitle) args.push('--context-title', String(opts.contextTitle).slice(0, 500));
    if (opts.contextCaption) args.push('--context-caption', String(opts.contextCaption).slice(0, 4000));
    const result = await run(cfg.tinyasrBin, args, 600000);
    if (result.error === 'not_installed') {
      return { ok: false, status: 'tool_missing', provider: 'tinyasr', model: cfg.model,
        message: 'باینری TinyASR پیدا نشد؛ در Docker آماده است و بیرون از Docker مسیر TINYASR_BIN را تنظیم کن.' };
    }
    let data = null;
    try { data = JSON.parse(String(result.out || '').trim().split(/\r?\n/).pop()); } catch { /* خروجی نامعتبر */ }
    if (!result.ok || !data || !data.ok) {
      let detail = String(result.err || '').slice(-500);
      try { detail = JSON.parse(detail.trim().split(/\r?\n/).pop()).error || detail; } catch { /* متن خام */ }
      return { ok: false, status: 'transcribe_failed', provider: 'tinyasr', model: cfg.model,
        message: 'رونویسی TinyASR ناموفق بود' + (detail ? ': ' + detail : '.'), detail };
    }
    const transcript = String(data.text || '').trim();
    if (!transcript) return { ok: false, status: 'empty', provider: 'tinyasr', model: cfg.model, message: 'خروجی TinyASR خالی بود.' };
    return {
      ok: true, status: 'transcribed', provider: 'tinyasr', model: cfg.model, transcript,
      words: Array.isArray(data.words) ? data.words : [],
      language: data.language || cfg.language,
      audioSeconds: data.audioSeconds || null,
      elapsedMs: data.elapsedMs || null,
      message: `رونویسی محلی با TinyASR (${data.language || cfg.language}) انجام شد.`,
    };
  } finally {
    try { fs.unlinkSync(tmpWav); } catch { /* فایل موقت نبود */ }
  }
}

/** واج‌لبز (https://vajlabs.ir/docs) — گزینهٔ دوم، فقط با انتخاب صریح env.
 * شور Sync (shur-sync-stt): ویس کوتاه، حداکثر ۲ دقیقه/۲۵ مگابایت.
 * ماهور Async (mahur-async-stt): فایل بلند یا واژگان تخصصی؛ آپلود + ساخت
 * کار + polling تا completed/failed، با context (اسم ابزارها از کپشن).
 * POSTها هرگز خودکار تکرار نمی‌شوند تا هزینهٔ دوباره نتراشد؛ فقط polling
 * (GET) تا سقف زمانی ادامه پیدا می‌کند. کلید فقط در هدر Authorization
 * می‌رود و از همهٔ پیام‌های خطا حذف می‌شود. */
const VAJLABS_SYNC_MODEL = 'shur-sync-stt';
const VAJLABS_ASYNC_MODEL = 'mahur-async-stt';
const VAJLABS_ASYNC_SIZE_BYTES = 24 * 1024 * 1024; // نزدیک سقف ۲۵ مگابایتی شور
const VAJLABS_ASYNC_DURATION_SECONDS = 110; // نزدیک سقف ۲ دقیقه‌ای شور

function vajlabsUseAsync(cfg, file, opts = {}) {
  if (cfg.vajlabsModel === VAJLABS_ASYNC_MODEL) return true;
  if (cfg.vajlabsModel === VAJLABS_SYNC_MODEL) return false;
  if (cfg.vajlabsMode === 'async') return true;
  if (cfg.vajlabsMode === 'sync') return false;
  if (Number(opts.durationSeconds) > VAJLABS_ASYNC_DURATION_SECONDS) return true;
  try { return fs.statSync(file).size > VAJLABS_ASYNC_SIZE_BYTES; } catch { return false; }
}

function vajlabsErrorInfo(data) {
  const err = data && data.error;
  if (err && typeof err === 'object') {
    return { code: String(err.code || ''), message: String(err.message || '') };
  }
  if (typeof err === 'string') return { code: '', message: err };
  return {
    code: String((data && (data.error_code || data.code)) || ''),
    message: String((data && (data.error_message || data.message)) || ''),
  };
}

function vajlabsFailure(cfg, model, message) {
  return { ok: false, status: 'transcribe_failed', provider: 'vajlabs', model,
    message: sanitizeKey(cfg, message) };
}

function vajlabsHttpFailure(cfg, model, res, data, stepFa) {
  const { code, message } = vajlabsErrorInfo(data);
  const detail = [code, message].filter(Boolean).join(' — ').slice(0, 300);
  return vajlabsFailure(cfg, model,
    `رونویسی با واج‌لبز (${stepFa}) خطا داد: HTTP ${res.status}${detail ? ' — ' + detail : ''}.`);
}

async function readJsonSafe(res) {
  try { return await res.json(); } catch { return null; }
}

function vajlabsWordsFromTokens(tokens) {
  if (!Array.isArray(tokens)) return [];
  return tokens.map((t) => ({
    text: String((t && t.text) || ''),
    start: t && t.start_ms != null ? Number(t.start_ms) / 1000 : null,
    end: t && t.end_ms != null ? Number(t.end_ms) / 1000 : null,
    confidence: t && t.confidence != null ? Number(t.confidence) : null,
  })).filter((w) => w.text);
}

async function transcribeWithVajLabsSync(file, cfg, fetchFn, opts, started) {
  const model = cfg.vajlabsModel || VAJLABS_SYNC_MODEL;
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(file)]), path.basename(file));
  form.append('model', model);
  if (opts.clientReferenceId) form.append('client_reference_id', String(opts.clientReferenceId).slice(0, 200));
  const res = await fetchFn(`${cfg.vajlabsBaseUrl}/transcriptions/sync`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.vajlabsApiKey}` },
    body: form,
  });
  const data = await readJsonSafe(res);
  if (!res.ok) return vajlabsHttpFailure(cfg, model, res, data, 'شور Sync');
  const transcript = String((data && data.text) || '').trim();
  if (!transcript) return { ok: false, status: 'empty', provider: 'vajlabs', model, message: 'خروجی واج‌لبز (شور) خالی بود.' };
  return {
    ok: true, status: 'transcribed', provider: 'vajlabs', model: (data && data.model) || model,
    transcript,
    tokens: Array.isArray(data.tokens) ? data.tokens : [],
    words: vajlabsWordsFromTokens(data.tokens),
    language: 'fa',
    audioSeconds: data.audio_duration_ms != null ? Number(data.audio_duration_ms) / 1000 : null,
    elapsedMs: Date.now() - started,
    providerJobId: (data && data.id) || null,
    message: `رونویسی با واج‌لبز شور Sync (${(data && data.model) || model}) انجام شد.`,
  };
}

async function transcribeWithVajLabsAsync(file, cfg, fetchFn, opts, started) {
  const model = cfg.vajlabsModel || VAJLABS_ASYNC_MODEL;
  const headers = { Authorization: `Bearer ${cfg.vajlabsApiKey}` };

  // ۱) آپلود فایل (POST — بدون تکرار خودکار)
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(file)]), path.basename(file));
  const uploadRes = await fetchFn(`${cfg.vajlabsBaseUrl}/files`, { method: 'POST', headers, body: form });
  const uploadData = await readJsonSafe(uploadRes);
  if (!uploadRes.ok) return vajlabsHttpFailure(cfg, model, uploadRes, uploadData, 'آپلود فایل ماهور');
  const fileId = uploadData && (uploadData.id || uploadData.file_id);
  if (!fileId) return vajlabsFailure(cfg, model, 'رونویسی با واج‌لبز (ماهور Async) ناموفق بود: شناسهٔ فایل آپلودشده در پاسخ نبود.');

  // ۲) ساخت کار رونویسی؛ context از عنوان/کپشن برای اسم ابزارها و اصطلاح‌ها
  const context = [opts.contextTitle, opts.contextCaption]
    .filter((v) => v && String(v).trim())
    .map((v) => String(v).trim()).join('\n').slice(0, 4000);
  const payload = { file_id: fileId, model, language_hints: ['fa', 'en'] };
  if (context) payload.context = context;
  if (opts.clientReferenceId) payload.client_reference_id = String(opts.clientReferenceId).slice(0, 200);
  const createRes = await fetchFn(`${cfg.vajlabsBaseUrl}/transcriptions`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const createData = await readJsonSafe(createRes);
  if (!createRes.ok) return vajlabsHttpFailure(cfg, model, createRes, createData, 'ساخت کار ماهور');
  const jobId = createData && (createData.id || createData.transcription_id || createData.job_id);
  if (!jobId) return vajlabsFailure(cfg, model, 'رونویسی با واج‌لبز (ماهور Async) ناموفق بود: شناسهٔ کار در پاسخ نبود.');

  // ۳) polling وضعیت تا completed/failed یا سقف زمانی؛ خطای گذرای GET
  // (شبکه/۵xx/۴۲۹) کار را خراب نمی‌کند و تا سقف زمانی ادامه می‌یابد.
  const deadline = Date.now() + cfg.vajlabsPollTimeoutMs;
  let lastTransient = '';
  for (;;) {
    let data = null;
    try {
      const res = await fetchFn(`${cfg.vajlabsBaseUrl}/transcriptions/${encodeURIComponent(jobId)}`, {
        method: 'GET', headers,
      });
      data = await readJsonSafe(res);
      if (!res.ok) {
        if (res.status === 429 || res.status >= 500) {
          lastTransient = `HTTP ${res.status}`;
        } else {
          return vajlabsHttpFailure(cfg, model, res, data, 'پیگیری کار ماهور');
        }
      }
    } catch (e) {
      lastTransient = String((e && e.message) || e);
    }
    const status = String((data && data.status) || '').toLowerCase();
    if (status === 'completed') {
      const t = (data && data.transcript) || {};
      const transcript = String(t.text || data.text || '').trim();
      if (!transcript) return { ok: false, status: 'empty', provider: 'vajlabs', model, providerJobId: jobId, message: 'خروجی واج‌لبز (ماهور) خالی بود.' };
      const segments = Array.isArray(t.segments) ? t.segments : [];
      const tokens = segments.flatMap((s) => (s && (s.tokens || s.words)) || []);
      const durationMs = data.audio_duration_ms != null ? data.audio_duration_ms
        : (t.audio_duration_ms != null ? t.audio_duration_ms : null);
      return {
        ok: true, status: 'transcribed', provider: 'vajlabs', model: (data && data.model) || model,
        transcript, segments, tokens, words: vajlabsWordsFromTokens(tokens),
        language: t.language || 'fa',
        audioSeconds: durationMs != null ? Number(durationMs) / 1000 : null,
        elapsedMs: Date.now() - started,
        providerJobId: jobId,
        message: `رونویسی با واج‌لبز ماهور Async (${(data && data.model) || model}) انجام شد.`,
      };
    }
    if (status === 'failed') {
      const { code, message } = vajlabsErrorInfo(data);
      const detail = [code, message].filter(Boolean).join(' — ').slice(0, 300);
      return { ...vajlabsFailure(cfg, model,
        `کار رونویسی واج‌لبز (ماهور Async) ناموفق شد${detail ? ': ' + detail : '.'}`),
        providerJobId: jobId };
    }
    if (Date.now() >= deadline) {
      return { ...vajlabsFailure(cfg, model,
        `رونویسی با واج‌لبز (ماهور Async) در سقف زمانی ${Math.round(cfg.vajlabsPollTimeoutMs / 1000)} ثانیه تمام نشد (کار ${jobId} هنوز ${status || 'نامشخص'} است${lastTransient ? '؛ آخرین خطای گذرا: ' + lastTransient.slice(0, 200) : ''}).`),
        providerJobId: jobId };
    }
    await new Promise((resolve) => setTimeout(resolve, cfg.vajlabsPollIntervalMs));
  }
}

async function transcribeWithVajLabs(file, cfg, fetchFn = fetch, opts = {}) {
  const started = Date.now();
  const useAsync = vajlabsUseAsync(cfg, file, opts);
  const model = cfg.vajlabsModel || (useAsync ? VAJLABS_ASYNC_MODEL : VAJLABS_SYNC_MODEL);
  try {
    return useAsync
      ? await transcribeWithVajLabsAsync(file, cfg, fetchFn, opts, started)
      : await transcribeWithVajLabsSync(file, cfg, fetchFn, opts, started);
  } catch (e) {
    return vajlabsFailure(cfg, model,
      `رونویسی با واج‌لبز (${useAsync ? 'ماهور Async' : 'شور Sync'}) ناموفق بود: ${(e && e.message) || e}`);
  }
}

/** رونویسی یک فایل با ارائه‌دهندهٔ تنظیم‌شده. هرگز موفقیت جعل نمی‌کند. */
async function transcribeFile(file, env = process.env, fetchFn = fetch, opts = {}) {
  const cfg = transcribeConfig(env);
  if (cfg.provider === 'none') {
    return { ok: false, status: 'needs_transcript_no_provider', provider: 'none',
      message: 'رونویسی لازم است ولی ارائه‌دهنده‌ای تنظیم نیست (TRANSCRIBE_PROVIDER). متن موجود تحلیل شد؛ برای رونویسی، tinyasr/vajlabs/nvidia/groq/local را در .env تنظیم کن یا ترنسکریپت را دستی بچسبان.' };
  }
  if (!cfg.configured) {
    return { ok: false, status: 'needs_transcript_no_provider', provider: cfg.provider,
      message: cfg.provider === 'tinyasr'
        ? 'ارائه‌دهندهٔ TinyASR ناقص تنظیم شده: TINYASR_MODEL و TINYASR_VAD لازم‌اند (در Docker آماده‌اند).'
        : cfg.provider === 'vajlabs'
          ? 'ارائه‌دهندهٔ واج‌لبز ناقص تنظیم شده: VAJLABS_API_KEY در .env سمت سرور لازم است (کلید را فقط همان‌جا بگذار، نه در چت یا گیت).'
          : cfg.provider === 'nvidia'
            ? 'ارائه‌دهندهٔ انویدیا ناقص تنظیم شده: TRANSCRIBE_API_KEY و NVIDIA_ASR_URL (آدرس کامل endpoint مدل ASR از صفحهٔ مدل در build.nvidia.com) هر دو لازم‌اند.'
            : `ارائه‌دهندهٔ ${cfg.provider} ناقص تنظیم شده: TRANSCRIBE_API_KEY لازم است.` };
  }
  if (!file || !fs.existsSync(file)) {
    return { ok: false, status: 'no_file', provider: cfg.provider, message: 'فایل مدیا برای رونویسی در دسترس نیست (دانلود انجام نشده یا ناموفق بوده).' };
  }
  if (cfg.provider === 'tinyasr') return transcribeWithTinyAsr(file, cfg, opts);
  if (cfg.provider === 'vajlabs') return transcribeWithVajLabs(file, cfg, fetchFn, opts);
  if (cfg.provider === 'local') {
    const r = await transcribeLocal(file, env);
    return { ...r, provider: 'local', model: env.WHISPER_MODEL || 'small' };
  }
  const url = cfg.provider === 'nvidia' ? cfg.nvidiaAsrUrl : `${cfg.baseUrl}/audio/transcriptions`;
  try {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)]), path.basename(file));
    if (cfg.provider === 'groq') form.append('model', cfg.model);
    if (cfg.language) form.append('language', cfg.language);
    form.append('response_format', 'json');
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      body: form,
    });
    let data = null;
    try { data = await res.json(); } catch { /* پاسخ غیر JSON */ }
    if (!res.ok) {
      return { ok: false, status: 'transcribe_failed', provider: cfg.provider, model: cfg.model,
        message: sanitizeKey(cfg, `رونویسی با ${cfg.provider} خطا داد: HTTP ${res.status}${data && data.error ? ' — ' + JSON.stringify(data.error).slice(0, 200) : ''}`) };
    }
    const transcript = String((data && (data.text || data.transcript)) || '').trim();
    if (!transcript) return { ok: false, status: 'empty', provider: cfg.provider, model: cfg.model, message: 'خروجی رونویسی خالی بود.' };
    return { ok: true, status: 'transcribed', provider: cfg.provider, model: cfg.model, transcript, message: `رونویسی با ${cfg.provider} (${cfg.model}) انجام شد.` };
  } catch (e) {
    return { ok: false, status: 'transcribe_failed', provider: cfg.provider, model: cfg.model,
      message: sanitizeKey(cfg, `رونویسی با ${cfg.provider} ناموفق بود: ${(e && e.message) || e}`) };
  }
}

function hasMedia(item) {
  if (['video', 'reel', 'audio', 'voice', 'video_note'].includes(String(item.mediaType || '').toLowerCase())) return true;
  return /instagram\.com\/(reel|reels|p|tv)\//i.test(item.sourceUrl || '');
}

/**
 * دروازهٔ کامل قبل از تحلیل:
 * متن کافی ← بدون دانلود/رونویسی، با ثبت دلیل روی آیتم.
 * متن ناکافی + رسانه ← دانلود (اگر لازم) و رونویسی با ارائه‌دهندهٔ env.
 * خروجی: { item (ممکن است transcript گرفته باشد), transcriptStatus, transcriptReason }
 */
async function ensureTranscript(item, { env = process.env, fetchFn = fetch, downloadDir, fetchMediaFn = fetchMedia, transcribeFn = transcribeFile } = {}) {
  if (item.transcript && String(item.transcript).trim()) {
    return { item, transcriptStatus: 'already_have', transcriptReason: 'ترنسکریپت از قبل روی آیتم هست؛ رونویسی دوباره انجام نشد.' };
  }
  const assessment = await assessSufficiency(item, env, fetchFn);
  if (!assessment.needsTranscript) {
    return { item, transcriptStatus: 'skipped_caption_sufficient',
      transcriptReason: `رونویسی به دلیل کافی بودن کپشن/متن رد شد. ${assessment.reason}` };
  }
  if (!hasMedia(item)) {
    return { item, transcriptStatus: 'needs_transcript_no_media',
      transcriptReason: `متن موجود کافی نیست ولی رسانه‌ای برای رونویسی در دسترس نیست. ${assessment.reason}` };
  }
  const cfg = transcribeConfig(env);
  if (!cfg.configured) {
    const r = await transcribeFn('', env, fetchFn); // فقط برای پیام شفاف وضعیت
    return { item, transcriptStatus: r.status, transcriptReason: `${r.message} دلیل نیاز: ${assessment.reason}` };
  }
  let file = item.mediaFile && fs.existsSync(item.mediaFile) ? item.mediaFile : '';
  if (!file) {
    const dir = downloadDir || env.MEDIA_DIR || path.join(__dirname, '..', 'data', 'media');
    const dl = await fetchMediaFn(item, env, dir);
    if (!dl.ok || !dl.file) {
      return { item, transcriptStatus: 'needs_transcript_download_failed',
        transcriptReason: `رونویسی لازم بود ولی دانلود رسانه ناموفق بود: ${dl.message || dl.status}` };
    }
    file = dl.file;
  }
  const r = await transcribeFn(file, env, fetchFn, {
    contextTitle: item.title || '',
    contextCaption: [item.caption, item.rawText, item.leadMagnet && item.leadMagnet.dmText].filter(Boolean).join('\n'),
    durationSeconds: item.durationSeconds || item.mediaDurationSeconds || undefined,
  });
  if (!r.ok) {
    return { item, transcriptStatus: r.status, transcriptReason: r.message };
  }
  return { item: { ...item, transcript: r.transcript }, transcriptStatus: 'transcribed',
    transcriptReason: `${r.message} دلیل: ${assessment.reason}` };
}

const STATUS_FA = {
  already_have: 'ترنسکریپت از قبل موجود بود',
  skipped_caption_sufficient: 'رونویسی لازم نشد؛ کپشن/متن کافی بود',
  transcribed: 'ویدیو رونویسی شد و متن به تحلیل رسید',
  needs_transcript_no_provider: 'رونویسی لازم است ولی ارائه‌دهنده تنظیم نیست',
  needs_transcript_no_media: 'رونویسی لازم است ولی رسانه در دسترس نیست',
  needs_transcript_download_failed: 'رونویسی لازم بود ولی دانلود رسانه ناموفق بود',
  transcribe_failed: 'رونویسی ناموفق بود',
  no_file: 'فایل رسانه برای رونویسی نیست',
  empty: 'خروجی رونویسی خالی بود',
  not_requested: 'بررسی رونویسی انجام نشده',
};

module.exports = {
  collectExistingText, assessOffline, assessSufficiency,
  transcribeConfig, transcribeFile, transcribeWithTinyAsr, transcribeWithVajLabs, vajlabsUseAsync, ensureTranscript, hasMedia, STATUS_FA,
};
