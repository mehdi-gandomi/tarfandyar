'use strict';
/** راه‌اندازی webhook تلگرام برای وقتی سرور و دامنهٔ HTTPS آماده شد (مرحلهٔ بعد).
 *  استفاده:
 *    PUBLIC_BASE_URL=https://example.com npm run telegram:webhook
 *    npm run telegram:webhook -- --delete   (حذف webhook، برای برگشت به polling)
 *  توکن هرگز چاپ نمی‌شود؛ getMe فقط یوزرنیم بات را نشان می‌دهد. */
const path = require('path');
const { loadEnvFile } = require('../src/app');
const { getMe, setWebhook, deleteWebhook, getWebhookInfo } = require('../src/telegram');

loadEnvFile(path.join(__dirname, '..', '.env'));
const env = process.env;

async function main() {
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.error('TELEGRAM_BOT_TOKEN در .env نیست.');
    process.exit(1);
  }
  const me = await getMe(env);
  if (!me.ok) { console.error('بررسی توکن بات ناموفق بود:', me.error || me.reason); process.exit(1); }
  console.log(`بات: @${me.result.username}`);

  if (process.argv.includes('--delete')) {
    const del = await deleteWebhook(env);
    console.log(del.ok ? 'webhook حذف شد؛ حالا می‌توانی با npm run telegram polling محلی بگیری.'
      : 'حذف webhook ناموفق بود: ' + del.error);
    process.exit(del.ok ? 0 : 1);
  }
  const r = await setWebhook(env);
  if (!r.ok) {
    console.error('ست‌کردن webhook ناموفق بود:', r.error);
    console.error('PUBLIC_BASE_URL باید آدرس HTTPS سرور باشد، مثل https://example.com');
    process.exit(1);
  }
  const info = await getWebhookInfo(env);
  console.log('webhook ست شد روی:', info.ok && info.result ? info.result.url : '(نامشخص)');
  if (!env.TELEGRAM_WEBHOOK_SECRET)
    console.log('هشدار: TELEGRAM_WEBHOOK_SECRET تنظیم نیست؛ روی سرور عمومی حتماً تنظیمش کن.');
}

main().catch(e => { console.error('خطای پیش‌بینی‌نشده:', e.message); process.exit(1); });
