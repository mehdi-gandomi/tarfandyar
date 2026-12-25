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

module.exports = { allowedSenderIds, isSenderAllowed, replyEnabled, confirmationText, sendInstagramReply };
