'use strict';
/** آداپتورهای اختیاری مدیا: yt-dlp برای دانلود، ffmpeg/Whisper برای ترنسکریپت.
 *  هیچ موفقیتی جعل نمی‌شود؛ نبود ابزار یا خطای اینستا شفاف برگردانده می‌شود. */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function run(cmd, args, timeoutMs = 120000) {
  return new Promise(resolve => {
    let out = '', err = '';
    let child;
    try { child = spawn(cmd, args, { windowsHide: true }); }
    catch (e) { return resolve({ ok: false, error: String(e.message || e) }); }
    const timer = setTimeout(() => { try { child.kill(); } catch {} resolve({ ok: false, error: 'timeout' }); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); resolve({ ok: false, error: e.code === 'ENOENT' ? 'not_installed' : String(e.message || e) }); });
    child.on('close', code => { clearTimeout(timer); resolve({ ok: code === 0, code, out, err: err.slice(-2000) }); });
  });
}

async function toolStatus(env = process.env) {
  const check = async (name, cmd, args) => {
    const r = await run(cmd, args, 8000);
    return { name, available: r.ok, hint: r.ok ? '' : 'نصب نیست یا در PATH نیست' };
  };
  const [ytdlp, ffmpeg, whisper, tinyasr] = await Promise.all([
    check('yt-dlp', env.YTDLP_PATH || 'yt-dlp', ['--version']),
    check('ffmpeg', env.FFMPEG_PATH || 'ffmpeg', ['-version']),
    check('whisper', env.WHISPER_PATH || 'whisper', ['--help']),
    check('tinyasr', env.TINYASR_BIN || 'tarfandyar-tinyasr', ['--help']),
  ]);
  return { ytdlp, ffmpeg, whisper, tinyasr, cookiesFileConfigured: !!(env.YTDLP_COOKIES_FILE && fs.existsSync(env.YTDLP_COOKIES_FILE)) };
}

/** تلاش برای دانلود مدیای یک آیتم. خروجی: {ok, status, message, file?} */
async function fetchMedia(item, env = process.env, downloadDir) {
  if (!item.sourceUrl) return { ok: false, status: 'no_url', message: 'این آیتم لینک منبع ندارد؛ فایل را دستی آپلود کن یا متن/ترنسکریپت را بچسبان.' };
  const args = ['--no-playlist', '-f', 'mp4/best', '-o', path.join(downloadDir, item.id + '.%(ext)s')];
  if (env.YTDLP_COOKIES_FILE && fs.existsSync(env.YTDLP_COOKIES_FILE)) args.push('--cookies', env.YTDLP_COOKIES_FILE);
  args.push(item.sourceUrl);
  fs.mkdirSync(downloadDir, { recursive: true });
  const r = await run(env.YTDLP_PATH || 'yt-dlp', args, 180000);
  if (r.error === 'not_installed') return { ok: false, status: 'tool_missing', message: 'yt-dlp نصب نیست. نصبش کن یا از fallback دستی (آپلود فایل/چسباندن ترنسکریپت) استفاده کن.' };
  if (!r.ok) return { ok: false, status: 'download_failed', message: 'دانلود از اینستا ناموفق بود (دیوار لاگین/ریت‌لیمیت محتمل است). کوکی اکانت جداگانه را در YTDLP_COOKIES_FILE بگذار یا دستی آپلود کن.', detail: (r.err || '').slice(-500) };
  const file = fs.readdirSync(downloadDir).find(f => f.startsWith(item.id + '.'));
  return { ok: true, status: 'downloaded', message: 'مدیا دانلود شد.', file: file ? path.join(downloadDir, file) : '' };
}

/** ترنسکریپت با Whisper محلی اگر نصب باشد؛ وگرنه وضعیت شفاف. */
async function transcribe(file, env = process.env) {
  if (!file || !fs.existsSync(file)) return { ok: false, status: 'no_file', message: 'فایل مدیا وجود ندارد.' };
  const outDir = path.dirname(file);
  const r = await run(env.WHISPER_PATH || 'whisper',
    [file, '--model', env.WHISPER_MODEL || 'small', '--output_format', 'txt', '--output_dir', outDir], 600000);
  if (r.error === 'not_installed') return { ok: false, status: 'tool_missing', message: 'Whisper محلی نصب نیست؛ ترنسکریپت را دستی بچسبان یا از سرویس Whisper ابری استفاده کن.' };
  if (!r.ok) return { ok: false, status: 'transcribe_failed', message: 'ترنسکریپت ناموفق بود.', detail: (r.err || '').slice(-500) };
  const txt = file.replace(/\.[^.]+$/, '.txt');
  const transcript = fs.existsSync(txt) ? fs.readFileSync(txt, 'utf8').trim() : '';
  return { ok: !!transcript, status: transcript ? 'transcribed' : 'empty', transcript, message: transcript ? 'ترنسکریپت آماده شد.' : 'خروجی ترنسکریپت خالی بود.' };
}

module.exports = { toolStatus, fetchMedia, transcribe, run };
