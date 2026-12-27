'use strict';
/** polling محلی بات تلگرام: بدون سرور، دامنه و HTTPS — برای تست روی ویندوز مهدی.
 *  پیش‌نیاز: TELEGRAM_BOT_TOKEN در .env (از BotFather).
 *  نکته: polling و webhook هم‌زمان نمی‌شود. اگر قبلاً webhook ست کرده‌ای،
 *  یک بار با TELEGRAM_DELETE_WEBHOOK=1 اجرا کن تا اول حذف شود. */
const path = require('path');
const { createApp, loadEnvFile } = require('../src/app');
const { getMe, getWebhookInfo, deleteWebhook, runPolling } = require('../src/telegram');

loadEnvFile(path.join(__dirname, '..', '.env'));
const env = process.env;

async function main() {
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.error('TELEGRAM_BOT_TOKEN در .env نیست. اول از BotFather بات بساز و توکن را فقط در .env بگذار (نه در چت).');
    process.exit(1);
  }
  const me = await getMe(env);
  if (!me.ok) {
    console.error('بررسی توکن بات ناموفق بود:', me.error || me.reason);
    console.error('توکن را در .env چک کن و مطمئن شو اینترنت وصل است.');
    process.exit(1);
  }
  console.log(`بات آماده است: @${me.result.username}`);

  const info = await getWebhookInfo(env);
  const webhookUrl = info.ok && info.result && info.result.url;
  if (webhookUrl) {
    if (String(env.TELEGRAM_DELETE_WEBHOOK || '') === '1') {
      const del = await deleteWebhook(env);
      if (!del.ok) { console.error('حذف webhook ناموفق بود:', del.error); process.exit(1); }
      console.log('webhook قبلی حذف شد؛ حالا polling شروع می‌شود.');
    } else {
      console.error('برای این بات webhook فعال است و polling هم‌زمان با آن نمی‌شود.');
      console.error('برای تست محلی یک بار این‌طور اجرا کن تا webhook حذف شود:');
      console.error('  PowerShell:  $env:TELEGRAM_DELETE_WEBHOOK=1; npm run telegram');
      process.exit(1);
    }
  }

  const { handleTelegramUpdate } = createApp({ env });
  const controller = new AbortController();
  process.on('SIGINT', () => {
    console.log('\nدر حال توقف تمیز بات…');
    controller.abort();
  });
  console.log('بات در حال گوش دادن است. اگر حسابت وصل نیست، از پنل تنظیمات ← اتصال تلگرام را بزن؛ بعد یک لینک تست بفرست. توقف با Ctrl+C');
  const result = await runPolling({ env, handleUpdate: handleTelegramUpdate, signal: controller.signal });
  if (!result.ok) process.exit(1);
  console.log('بات متوقف شد.');
}

main().catch(e => { console.error('خطای پیش‌بینی‌نشده:', e.message); process.exit(1); });
