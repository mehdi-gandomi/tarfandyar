'use strict';
/** بات تلگرام ترفند‌یار — مسیر اصلی شروع (بدون سرور و دامنه، با polling محلی).
 *  مهدی لینک اینستا، متن ترفند یا متن دایرکت lead-magnet را برای بات می‌فرستد؛
 *  آیتم ذخیره و تحلیل و دسته‌بندی می‌شود و جواب تأییدی در همان چت برمی‌گردد.
 *  همین handler هم برای webhook و هم برای polling استفاده می‌شود.
 *  توکن فقط از env می‌آید و در هیچ خطا یا لاگی چاپ نمی‌شود. */
const fs = require('fs');
const path = require('path');
const { parseTelegramUpdate } = require('./webhooks');

const VOICE_MEDIA_TYPES = ['voice', 'audio', 'video_note'];
const TELEGRAM_DOWNLOAD_LIMIT_BYTES = 20 * 1024 * 1024; // سقف دانلود فایل برای بات تلگرام

function allowedUserIds(env = process.env) {
  return String(env.TELEGRAM_ALLOWED_USER_IDS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
}
function pairedOwnerId(store) {
  try {
    const t = store && store.getTelegramSettings ? store.getTelegramSettings() : null;
    return t && t.ownerId ? String(t.ownerId) : '';
  } catch { return ''; }
}
function isUserAllowed(env, userId, store = null) {
  const list = allowedUserIds(env);
  const ownerId = pairedOwnerId(store);
  if (userId && (list.includes(String(userId)) || (ownerId && ownerId === String(userId)))) return true;
  if (list.length || ownerId) return false;
  // حالت باز فقط صریح و برای توسعه/تست؛ پیش‌فرض امن، اتصال از پنل است.
  return String(env.TELEGRAM_ALLOW_ALL || '') === '1';
}
function telegramAccessConfigured(env, store = null) {
  return allowedUserIds(env).length > 0 || !!pairedOwnerId(store)
    || String(env.TELEGRAM_ALLOW_ALL || '') === '1';
}

function sanitize(env, text) {
  let out = String(text || '');
  if (env.TELEGRAM_BOT_TOKEN) out = out.split(env.TELEGRAM_BOT_TOKEN).join('<token>');
  return out;
}

/** فراخوانی Bot API. هرگز throw نمی‌کند و توکن را در خروجی نمی‌گذارد. */
async function telegramApi(env, method, payload = {}, fetchFn = fetch) {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, skipped: true, reason: 'no_token' };
  const base = String(env.TELEGRAM_API_BASE_URL || 'https://api.telegram.org').replace(/\/+$/, '');
  try {
    const res = await fetchFn(`${base}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    let data = null;
    try { data = await res.json(); } catch { /* پاسخ غیر JSON */ }
    if (!res.ok || (data && data.ok === false)) {
      const desc = data && data.description ? data.description : `HTTP ${res.status}`;
      return { ok: false, error: sanitize(env, desc), status: res.status };
    }
    return { ok: true, result: data ? data.result : null };
  } catch (e) {
    return { ok: false, error: sanitize(env, (e && e.message) || e) };
  }
}

function voiceExtension(filePath, mime, mediaType) {
  let ext = path.extname(String(filePath || '')).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (ext === 'oga') ext = 'ogg'; // ویس تلگرام ogg/opus است؛ پسوند oga را ارائه‌دهنده‌ها نمی‌شناسند
  if (ext && ext.length <= 5) return ext;
  const byMime = { 'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/webm': 'webm', 'video/mp4': 'mp4' };
  return byMime[String(mime || '').toLowerCase()]
    || (mediaType === 'video_note' ? 'mp4' : mediaType === 'audio' ? 'mp3' : 'ogg');
}

/**
 * دانلود ویس/صدای تلگرام: getFile و بعد GET فایل، ذخیره زیر پوشهٔ مدیا.
 * خروجی همیشه آبجکت است؛ توکن در هیچ پیام/خطایی نمی‌آید و موفقیتی جعل نمی‌شود.
 */
async function downloadTelegramVoice({ env = process.env, fetchFn = fetch, fileId, mime = '',
  mediaType = 'voice', fileSize = null, itemId = 'voice', messageId = '', mediaDir } = {}) {
  if (!fileId) return { ok: false, status: 'no_file_id', message: 'شناسهٔ فایل ویس در پیام تلگرام نبود.' };
  if (fileSize && Number(fileSize) > TELEGRAM_DOWNLOAD_LIMIT_BYTES) {
    return { ok: false, status: 'too_large',
      message: 'ویس بزرگ‌تر از سقف دانلود بات تلگرام (۲۰ مگابایت) است و دانلود نشد؛ فایل کوچک‌تر بفرست یا متن/ترنسکریپت را دستی بچسبان.' };
  }
  if (!env.TELEGRAM_BOT_TOKEN) {
    return { ok: false, status: 'no_token', message: 'توکن بات تلگرام تنظیم نیست؛ ویس دانلود نشد.' };
  }
  const info = await telegramApi(env, 'getFile', { file_id: fileId }, fetchFn);
  if (!info.ok || !info.result || !info.result.file_path) {
    return { ok: false, status: 'download_failed',
      message: sanitize(env, `گرفتن فایل ویس از تلگرام ناموفق بود: ${info.error || info.reason || 'پاسخ نامعتبر'}`) };
  }
  const filePath = String(info.result.file_path);
  if (filePath.startsWith('/') || filePath.includes('..') || filePath.includes('\\')) {
    return { ok: false, status: 'download_failed', message: 'مسیر فایل برگشتی از تلگرام نامعتبر بود؛ ویس دانلود نشد.' };
  }
  if (info.result.file_size && Number(info.result.file_size) > TELEGRAM_DOWNLOAD_LIMIT_BYTES) {
    return { ok: false, status: 'too_large',
      message: 'ویس بزرگ‌تر از سقف دانلود بات تلگرام (۲۰ مگابایت) است و دانلود نشد؛ فایل کوچک‌تر بفرست یا متن/ترنسکریپت را دستی بچسبان.' };
  }
  const base = String(env.TELEGRAM_API_BASE_URL || 'https://api.telegram.org').replace(/\/+$/, '');
  const timeoutMs = Math.max(1000, Number(env.TELEGRAM_DOWNLOAD_TIMEOUT_MS || 60000) || 60000);
  let buffer;
  try {
    const init = { method: 'GET' };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(timeoutMs);
    const res = await fetchFn(`${base}/file/bot${env.TELEGRAM_BOT_TOKEN}/${filePath}`, init);
    if (!res.ok) {
      return { ok: false, status: 'download_failed',
        message: `دانلود ویس از تلگرام ناموفق بود: HTTP ${res.status}` };
    }
    buffer = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    return { ok: false, status: 'download_failed',
      message: sanitize(env, `دانلود ویس از تلگرام ناموفق بود: ${(e && e.message) || e}`) };
  }
  if (!buffer.length) return { ok: false, status: 'download_failed', message: 'فایل ویس دانلودشده خالی بود.' };
  if (buffer.length > TELEGRAM_DOWNLOAD_LIMIT_BYTES) {
    return { ok: false, status: 'too_large',
      message: 'ویس بزرگ‌تر از سقف دانلود بات تلگرام (۲۰ مگابایت) است و ذخیره نشد.' };
  }
  const dir = env.MEDIA_DIR || mediaDir || path.join(__dirname, '..', 'data', 'media');
  const safeId = String(itemId).replace(/[^a-zA-Z0-9_-]/g, '') || 'voice';
  const safeMsg = String(messageId).replace(/[^a-zA-Z0-9_-]/g, '');
  const file = path.join(dir, `${safeId}${safeMsg ? '-' + safeMsg : ''}.${voiceExtension(filePath, mime, mediaType)}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, buffer);
  } catch (e) {
    return { ok: false, status: 'download_failed',
      message: sanitize(env, `ذخیرهٔ فایل ویس ناموفق بود: ${(e && e.message) || e}`) };
  }
  return { ok: true, status: 'downloaded', file, size: buffer.length, message: 'ویس از تلگرام دانلود شد.' };
}

function panelButton(env) {
  const url = String(env.PANEL_URL || '').trim();
  if (!/^https?:\/\//.test(url)) return undefined;
  return { inline_keyboard: [[{ text: 'باز کردن پنل ترفند‌یار', url }]] };
}

async function sendTelegramMessage({ env = process.env, chatId, text, replyToMessageId, withPanelButton = false, fetchFn = fetch } = {}) {
  if (!chatId) return { sent: false, skipped: true, reason: 'no_chat' };
  const payload = { chat_id: chatId, text: String(text || '').slice(0, 4000) };
  if (replyToMessageId) payload.reply_parameters = { message_id: replyToMessageId };
  if (withPanelButton) {
    const markup = panelButton(env);
    if (markup) payload.reply_markup = markup;
  }
  const r = await telegramApi(env, 'sendMessage', payload, fetchFn);
  if (r.ok) return { sent: true };
  if (r.skipped) return { sent: false, skipped: true, reason: r.reason };
  return { sent: false, error: r.error };
}

function confirmationText(item, duplicate, isMedia = false) {
  const a = (item && item.analysis) || {};
  const title = (item && item.title) || a.title || 'بدون عنوان';
  const lines = [duplicate
    ? 'این مورد قبلاً در ترفند‌یار ثبت شده بود.'
    : 'ثبت شد ✅ در پنل ترفند‌یار ذخیره و دسته‌بندی شد.',
    `«${String(title).slice(0, 120)}»`];
  const category = (item && item.category) || a.category;
  if (category) lines.push(`دسته: ${category}`);
  const tags = ((item && item.tags) || a.tags || []).slice(0, 5);
  if (tags.length) lines.push('تگ: ' + tags.map(t => '#' + t).join(' '));
  if (a.practicalTip) lines.push('نکتهٔ عملی: ' + String(a.practicalTip).slice(0, 220));
  const ts = item && item.transcriptStatus;
  const isVoice = VOICE_MEDIA_TYPES.includes(String((item && item.mediaType) || ''));
  const voiceLabel = item && item.mediaType === 'audio' ? 'فایل صوتی'
    : item && item.mediaType === 'video_note' ? 'پیام ویدیویی' : 'ویس';
  const reason = item && item.transcriptReason ? String(item.transcriptReason).slice(0, 220) : '';
  if (ts === 'skipped_caption_sufficient') lines.push('🎙 رونویسی لازم نشد؛ کپشن/متن برای استخراج ابزار و مراحل کافی بود.');
  else if (ts === 'transcribed') lines.push(isVoice
    ? `🎙 ${voiceLabel} دانلود و رونویسی شد و متنش هم تحلیل شد.`
    : '🎙 ویدیو رونویسی شد و متن آن هم تحلیل شد.');
  else if (isVoice && ts === 'needs_transcript_download_failed') {
    lines.push(`🎙 ${voiceLabel} رسید ولی دانلود/رونویسی‌اش ناموفق بود${reason ? ': ' + reason : '؛ دلیلش در پنل روی آیتم ثبت شده.'}`);
  } else if (isVoice && ts === 'needs_transcript_no_provider') {
    lines.push(`🎙 ${voiceLabel} رسید و دانلود شد، ولی ارائه‌دهندهٔ رونویسی تنظیم نیست؛ دلیلش در پنل روی آیتم ثبت شده.`);
  } else if (isVoice && ['transcribe_failed', 'empty', 'no_file'].includes(ts)) {
    lines.push(`🎙 ${voiceLabel} رسید ولی رونویسی‌اش ناموفق بود${reason ? ': ' + reason : '؛ دلیلش در پنل روی آیتم ثبت شده.'}`);
  } else if (ts && ts.startsWith('needs_transcript')) lines.push('🎙 متن موجود کافی نبود و رونویسی انجام نشد؛ دلیلش در پنل روی آیتم ثبت شده.');
  if (isMedia && !isVoice) lines.push('توجه: فعلاً متن و کپشن ثبت می‌شود و خود فایل مدیا دانلود نمی‌شود.');
  return lines.join('\n');
}

function helpText() {
  return [
    'سلام! من ترفند‌یارم ✨',
    'هر چیزی که نمی‌خوای توی سیو و دایرکت اینستا گم بشه رو برام بفرست:',
    '• لینک پست یا ریل اینستاگرام',
    '• متن یک ترفند یا نکته',
    '• متن دایرکت lead-magnet (همانی که بعد از کامنت گذاشتن برات اومده) — با «دایرکت:» شروعش کن یا همان متن را فوروارد کن',
    '• ویس یا فایل صوتی (دانلود و با ارائه‌دهندهٔ رونویسی تنظیم‌شده به متن تبدیل می‌شود؛ سقف دانلود بات ۲۰ مگابایت)',
    '• عکس/ویدیو/فایل با کپشن (فعلاً متن و کپشن ثبت می‌شود، خود فایل دانلود نمی‌شود)',
    '',
    'دستورها:',
    '/latest — پنج آیتم آخر',
    '/search عبارت — جستجو در آیتم‌ها',
    '/stats — آمار صندوق',
    '/id — شناسهٔ عددی تو (برای لیست مجاز)',
    '/help — همین راهنما',
  ].join('\n');
}

function statsText(stats) {
  const cats = Object.entries(stats.byCategory || {})
    .sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([k, v]) => `• ${k}: ${v}`).join('\n');
  return [
    '📊 آمار ترفند‌یار',
    `کل آیتم‌ها: ${stats.total}`,
    `صندوق ورودی (خوانده‌نشده): ${stats.inbox}`,
    `انجام‌شده: ${stats.done}`,
    `علاقه‌مندی: ${stats.favorites}`,
    `پیش‌نویس بلاگ: ${stats.drafts} | منتشرشده: ${stats.published}`,
    cats ? '\nدسته‌های پرتکرار:\n' + cats : '',
  ].filter(Boolean).join('\n');
}

function itemLine(item, i) {
  const title = item.title || (item.analysis && item.analysis.title) || 'بدون عنوان';
  const cat = item.category ? ` [${item.category}]` : '';
  return `${i + 1}. ${String(title).slice(0, 90)}${cat}`;
}
function latestText(items) {
  if (!items.length) return 'هنوز آیتمی ثبت نشده. یک لینک یا متن بفرست تا شروع کنیم.';
  return '🕘 پنج آیتم آخر:\n' + items.map(itemLine).join('\n');
}
function searchText(query, items) {
  if (!items.length) return `برای «${query}» چیزی پیدا نشد.`;
  return `🔎 نتیجهٔ جستجوی «${query}» (${items.length} مورد):\n` + items.slice(0, 10).map(itemLine).join('\n');
}

function parseCommand(text) {
  const m = String(text || '').trim().match(/^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  return { name: m[1].toLowerCase(), arg: (m[2] || '').trim() };
}

/**
 * handler مشترک webhook و polling.
 * deps: store, env, fetchFn, analyzeAndSave, logger
 * خروجی همیشه آبجکت است و throw نمی‌کند؛ خطای ارسال جواب، ثبت آیتم را خراب نمی‌کند.
 */
function createTelegramHandler({ store, env = process.env, fetchFn = fetch, analyzeAndSave, logger = console, mediaDir } = {}) {
  async function reply(chatId, text, opts = {}) {
    const r = await sendTelegramMessage({ env, chatId, text, fetchFn, ...opts });
    if (!r.sent && !r.skipped) logger.log(`[telegram] ارسال جواب ناموفق بود: ${r.error}`);
    return r;
  }

  return async function handleTelegramUpdate(update) {
    const input = parseTelegramUpdate(update);
    if (!input) return { ok: true, ignored: true, reason: 'no_message' };
    const { _userId: userId, _userName: userName, _chatId: chatId, _messageId: messageId, _text: text, _isMedia: isMedia } = input;
    const cmd = parseCommand(text);

    // /id برای همه کار می‌کند؛ اتصال اصلی از پنل و بدون دست‌کاری .env انجام می‌شود.
    if (cmd && cmd.name === 'id') {
      const connected = isUserAllowed(env, userId, store);
      const r = await reply(chatId,
        `شناسهٔ عددی تو: ${userId || 'نامشخص'}\n${connected
          ? 'این حساب به ترفند‌یار وصل است و می‌تواند خوراک بدهد.'
          : 'این حساب هنوز وصل نیست. در پنل ترفند‌یار، تنظیمات ← اتصال تلگرام را بزن و لینک اتصال را باز کن؛ نیازی به ویرایش .env یا ری‌استارت نیست.'}`,
        { replyToMessageId: messageId });
      return { ok: true, action: 'id', reply: r };
    }
    // اتصال یک‌کلیکه از پنل: لینک t.me/<bot>?start=pair_... یا دستور /pair pair_...
    const pairCode = cmd && cmd.name === 'start' && /^pair_[a-f0-9]+$/i.test(cmd.arg) ? cmd.arg
      : cmd && cmd.name === 'pair' ? cmd.arg : '';
    if (pairCode) {
      const paired = store && store.pairTelegramOwner
        ? store.pairTelegramOwner(pairCode, userId, userName) : null;
      const r = await reply(chatId, paired
        ? '✅ وصل شدی. از این به بعد فقط همین حساب می‌تواند به ترفند‌یار خوراک بدهد؛ لینک ریل، متن ترفند یا ویس بفرست.'
        : 'لینک اتصال معتبر نیست یا منقضی شده. از پنل ترفند‌یار یک لینک اتصال تازه بساز.',
        { replyToMessageId: messageId, withPanelButton: !!paired });
      return { ok: true, action: paired ? 'paired' : 'pair_failed', reply: r };
    }
    if (!isUserAllowed(env, userId, store)) {
      if (!telegramAccessConfigured(env, store)) {
        const r = await reply(chatId,
          'این بات هنوز به حسابی وصل نشده. در پنل ترفند‌یار، تنظیمات ← اتصال تلگرام را بزن و لینک اتصال را باز کن؛ بعد از اتصال، پیام‌هایت ثبت می‌شوند.',
          { replyToMessageId: messageId });
        return { ok: true, ignored: true, reason: 'pairing_required', reply: r };
      }
      return { ok: true, ignored: true, reason: 'user_not_allowed' };
    }
    if (cmd) {
      let out = null;
      if (cmd.name === 'start' || cmd.name === 'help') out = helpText();
      else if (cmd.name === 'stats') out = statsText(store.stats());
      else if (cmd.name === 'latest') out = latestText(store.listItems({}).slice(0, 5));
      else if (cmd.name === 'search') {
        out = cmd.arg ? searchText(cmd.arg, store.listItems({ q: cmd.arg }))
          : 'عبارت جستجو را بعد از دستور بنویس؛ مثلاً: /search redis';
      } else out = 'این دستور را نمی‌شناسم. /help را بزن.';
      const r = await reply(chatId, out, { replyToMessageId: messageId, withPanelButton: true });
      return { ok: true, action: 'command:' + cmd.name, reply: r };
    }
    if (!text.trim() && !isMedia) return { ok: true, ignored: true, reason: 'empty' };

    const voice = {
      fileId: input._voiceFileId || '', mime: input._voiceMime || '',
      duration: input._voiceDuration || null, size: input._voiceSize || null,
    };
    const isVoice = VOICE_MEDIA_TYPES.includes(input.mediaType) && !!voice.fileId;
    delete input._userId; delete input._userName; delete input._chatId; delete input._messageId;
    delete input._text; delete input._isMedia;
    delete input._voiceFileId; delete input._voiceMime;
    delete input._voiceDuration; delete input._voiceSize;
    const { item, duplicate } = store.createItem(input);
    let saved = item;
    if (!duplicate) {
      let voiceFailure = null;
      if (isVoice) {
        const dl = await downloadTelegramVoice({ env, fetchFn, fileId: voice.fileId,
          mime: voice.mime, mediaType: item.mediaType, fileSize: voice.size,
          itemId: item.id, messageId, mediaDir });
        if (dl.ok) {
          saved = store.updateItem(item.id, { mediaFile: dl.file, mediaStatus: 'downloaded',
            durationSeconds: voice.duration || item.durationSeconds || null }) || item;
        } else {
          voiceFailure = dl;
          saved = store.updateItem(item.id, {
            mediaStatus: dl.status === 'too_large' ? 'too_large' : 'download_failed',
            transcriptStatus: 'needs_transcript_download_failed',
            transcriptReason: dl.message,
          }) || item;
        }
      }
      saved = await analyzeAndSave(saved);
      // تحلیل، وضعیت رونویسی را از دروازه می‌نویسد؛ اگر دانلود ویس از اول
      // ناموفق بوده، دلیل واقعی دانلود باید روی آیتم بماند، نه حدس دروازه.
      if (voiceFailure) {
        saved = store.updateItem(item.id, {
          mediaStatus: voiceFailure.status === 'too_large' ? 'too_large' : 'download_failed',
          transcriptStatus: 'needs_transcript_download_failed',
          transcriptReason: voiceFailure.message,
        }) || saved;
      }
    }
    const r = await reply(chatId, confirmationText(saved, duplicate, isMedia),
      { replyToMessageId: messageId, withPanelButton: true });
    return { ok: true, action: 'item', id: item.id, duplicate, reply: r };
  };
}

async function getMe(env, fetchFn = fetch) { return telegramApi(env, 'getMe', {}, fetchFn); }
async function getWebhookInfo(env, fetchFn = fetch) { return telegramApi(env, 'getWebhookInfo', {}, fetchFn); }
async function deleteWebhook(env, fetchFn = fetch) {
  return telegramApi(env, 'deleteWebhook', { drop_pending_updates: false }, fetchFn);
}
async function setWebhook(env, fetchFn = fetch) {
  const base = String(env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) return { ok: false, error: 'PUBLIC_BASE_URL باید آدرس HTTPS سرور باشد' };
  const payload = {
    url: base + '/webhooks/telegram',
    allowed_updates: ['message', 'edited_message'],
    drop_pending_updates: false,
  };
  if (env.TELEGRAM_WEBHOOK_SECRET) payload.secret_token = env.TELEGRAM_WEBHOOK_SECRET;
  return telegramApi(env, 'setWebhook', payload, fetchFn);
}

/**
 * یک دور polling: getUpdates با offset درست و پردازش ترتیبی آپدیت‌ها.
 * خروجی: { ok, nextOffset, processed } یا { ok:false, error, conflict }
 */
async function pollOnce({ env = process.env, fetchFn = fetch, handleUpdate, offset = 0, timeoutSec = 25 } = {}) {
  const r = await telegramApi(env, 'getUpdates', {
    offset, timeout: timeoutSec, allowed_updates: ['message', 'edited_message'],
  }, fetchFn);
  if (!r.ok) {
    return { ok: false, error: r.error || r.reason || 'getUpdates ناموفق بود',
      conflict: r.status === 409 || /conflict|webhook/i.test(r.error || '') };
  }
  let nextOffset = offset;
  let processed = 0;
  for (const update of r.result || []) {
    if (typeof update.update_id === 'number') nextOffset = Math.max(nextOffset, update.update_id + 1);
    await handleUpdate(update);
    processed++;
  }
  return { ok: true, nextOffset, processed };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** حلقهٔ polling محلی با مکث و تلاش مجدد روی خطای شبکه و توقف تمیز با signal. */
async function runPolling({ env = process.env, fetchFn = fetch, handleUpdate, logger = console,
  signal, timeoutSec = 25, sleepFn = sleep } = {}) {
  let offset = 0;
  let backoffMs = 3000;
  while (!signal || !signal.aborted) {
    const r = await pollOnce({ env, fetchFn, handleUpdate, offset, timeoutSec });
    if (signal && signal.aborted) break;
    if (r.ok) {
      offset = r.nextOffset;
      backoffMs = 3000;
    } else if (r.conflict) {
      logger.log('[telegram] خطای 409: یا webhook فعال است یا یک نمونهٔ دیگر بات در حال polling است.');
      logger.log('[telegram] برای polling محلی اول webhook را حذف کن: TELEGRAM_DELETE_WEBHOOK=1 npm run telegram');
      return { ok: false, conflict: true, error: r.error };
    } else {
      logger.log(`[telegram] خطای شبکه در getUpdates (${r.error})؛ ${Math.round(backoffMs / 1000)} ثانیه بعد دوباره تلاش می‌کنم.`);
      await sleepFn(backoffMs);
      backoffMs = Math.min(backoffMs * 2, 30000);
    }
  }
  return { ok: true, stopped: true, offset };
}

module.exports = {
  allowedUserIds, isUserAllowed, telegramAccessConfigured, pairedOwnerId, telegramApi, sendTelegramMessage, downloadTelegramVoice,
  VOICE_MEDIA_TYPES, TELEGRAM_DOWNLOAD_LIMIT_BYTES,
  confirmationText, helpText, statsText, latestText, searchText, parseCommand,
  createTelegramHandler, getMe, getWebhookInfo, deleteWebhook, setWebhook,
  pollOnce, runPolling,
};
