'use strict';
/** جواب تأییدی دایرکت اینستاگرام با API رسمی پیام (اکانت Professional).
 *  مدل: کاربر از اکانت شخصی‌اش به پیج جدای خودش شیر/فوروارد می‌کند ←
 *  وبهوک رسمی ← ذخیره و تحلیل ← همین جواب تأییدی در همان دایرکت.
 *  ارسال best-effort است: خطایش هرگز وبهوک یا آیتم را خراب نمی‌کند. */

function allowedSenderIds(env = process.env) {
  return String(env.INSTAGRAM_ALLOWED_SENDER_IDS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
}

/** اگر allowlist تنظیم نشده باشد همه مجازند (رفتار قبلی)؛ اگر تنظیم باشد فقط همان‌ها. */
function isSenderAllowed(env, senderId) {
  const list = allowedSenderIds(env);
  if (!list.length) return true;
  return !!senderId && list.includes(String(senderId));
}

function replyEnabled(env = process.env) {
  if (!env.INSTAGRAM_ACCESS_TOKEN) return false;
  const v = String(env.INSTAGRAM_REPLY_ENABLED ?? '').trim().toLowerCase();
  return !['0', 'false', 'no', 'off'].includes(v);
}

function confirmationText(item, duplicate) {
  const title = (item && (item.title || (item.analysis && item.analysis.title))) || 'بدون عنوان';
  const category = (item && item.category) || '';
  const head = duplicate
    ? 'این مورد قبلاً در ترفند‌یار ثبت شده بود.'
    : 'ثبت شد ✅ در پنل ترفند‌یار ذخیره و دسته‌بندی شد.';
  const lines = [head, `«${String(title).slice(0, 120)}»`];
  if (category) lines.push(`دسته: ${category}`);
  // سقف متن پیام اینستاگرام ۱۰۰۰ بایت UTF-8 است؛ متن بالا عمداً کوتاه نگه داشته شده.
  return lines.join('\n').slice(0, 300);
}

/**
 * ارسال جواب تأییدی به فرستنده (IGSID) از مسیر رسمی:
 * POST https://graph.instagram.com/<version>/me/messages
 * بدنه: { recipient: { id: IGSID }, message: { text } } با Bearer token.
 * برای مسیر Facebook Login می‌شود INSTAGRAM_GRAPH_BASE_URL را عوض کرد.
 * هرگز throw نمی‌کند؛ نتیجه را برمی‌گرداند و توکن را در هیچ خروجی‌ای نمی‌گذارد.
 */
async function sendInstagramReply({ env = process.env, recipientId, item, duplicate = false, fetchFn = fetch } = {}) {
  if (!replyEnabled(env)) return { sent: false, skipped: true, reason: 'reply_disabled_or_no_token' };
  if (!recipientId) return { sent: false, skipped: true, reason: 'no_recipient' };
  const base = String(env.INSTAGRAM_GRAPH_BASE_URL || 'https://graph.instagram.com').replace(/\/+$/, '');
  const version = String(env.INSTAGRAM_GRAPH_VERSION || 'v25.0').replace(/^\/+|\/+$/g, '');
  const accountId = String(env.INSTAGRAM_ACCOUNT_ID || 'me');
  const url = `${base}/${version}/${encodeURIComponent(accountId)}/messages`;
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.INSTAGRAM_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        recipient: { id: String(recipientId) },
        message: { text: confirmationText(item, duplicate) },
      }),
    });
    if (!res.ok) return { sent: false, error: `HTTP ${res.status}` };
    return { sent: true };
  } catch (e) {
    return { sent: false, error: String((e && e.message) || e) };
  }
}

/**
 * تمدید توکن طولانی‌مدت اینستا (مسیر Instagram Login) طبق مستندات رسمی متا:
 * GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...
 * شرایط متا: توکن حداقل ۲۴ ساعت عمر داشته باشد و هنوز منقضی نشده باشد؛
 * توکن تازه ۶۰ روز از لحظهٔ تمدید اعتبار دارد. توکن منقضی قابل تمدید نیست.
 * توکن تازه فقط در خروجی تابع برمی‌گردد تا اسکریپت آن را در .env بنویسد؛
 * هرگز چاپ یا لاگ نمی‌شود و در متن خطا هم نمی‌آید.
 */
async function refreshInstagramToken({ env = process.env, fetchFn = fetch } = {}) {
  const token = env.INSTAGRAM_ACCESS_TOKEN;
  if (!token) return { ok: false, skipped: true, reason: 'no_token' };
  const base = String(env.INSTAGRAM_GRAPH_BASE_URL || 'https://graph.instagram.com').replace(/\/+$/, '');
  const url = `${base}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`;
  try {
    const res = await fetchFn(url, { method: 'GET' });
    let data = null;
    try { data = await res.json(); } catch { /* پاسخ غیر JSON */ }
    if (!res.ok || !data || !data.access_token) {
      const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${res.status}`;
      return { ok: false, error: String(msg).split(token).join('<token>') };
    }
    return { ok: true, accessToken: data.access_token, tokenType: data.token_type || 'bearer',
      expiresIn: typeof data.expires_in === 'number' ? data.expires_in : null };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).split(token).join('<token>') };
  }
}

/** به‌روزرسانی یک کلید در متن فایل .env بدون دست‌زدن به بقیهٔ خط‌ها. */
function updateEnvText(text, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^\\s*#?\\s*${key}\\s*=.*$`, 'm');
  if (re.test(text)) return text.replace(re, line);
  return text.replace(/\s*$/, '\n') + line + '\n';
}

module.exports = { allowedSenderIds, isSenderAllowed, replyEnabled, confirmationText,
  sendInstagramReply, refreshInstagramToken, updateEnvText };
