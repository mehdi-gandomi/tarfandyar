'use strict';
/** تمدید توکن طولانی‌مدت اینستا (مرحلهٔ بعد، وقتی پیج و اپ متا آماده شد).
 *  توکن فعلی را از .env می‌خواند، از متا توکن تازه می‌گیرد و همان فایل .env را
 *  به‌روز می‌کند. توکن هرگز چاپ نمی‌شود؛ فقط مدت اعتبار تازه گفته می‌شود.
 *  شرایط متا: توکن حداقل ۲۴ ساعت عمر داشته باشد و هنوز منقضی نشده باشد. */
const fs = require('fs');
const path = require('path');
const { loadEnvFile } = require('../src/app');
const { refreshInstagramToken, updateEnvText } = require('../src/instagram');

const envFile = path.join(__dirname, '..', '.env');
loadEnvFile(envFile);

async function main() {
  if (!process.env.INSTAGRAM_ACCESS_TOKEN) {
    console.error('INSTAGRAM_ACCESS_TOKEN در .env نیست؛ اول راهنمای docs/meta-instagram-setup.md را انجام بده.');
    process.exit(1);
  }
  const r = await refreshInstagramToken({ env: process.env });
  if (!r.ok) {
    console.error('تمدید توکن ناموفق بود:', r.error || r.reason);
    console.error('اگر توکن منقضی شده باشد دیگر قابل تمدید نیست و باید از داشبورد متا توکن تازه بگیری.');
    process.exit(1);
  }
  const current = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  fs.writeFileSync(envFile, updateEnvText(current, 'INSTAGRAM_ACCESS_TOKEN', r.accessToken), 'utf8');
  const days = r.expiresIn ? Math.round(r.expiresIn / 86400) : null;
  console.log('توکن اینستا تمدید و در .env به‌روز شد.' + (days ? ` اعتبار تازه: حدود ${days} روز.` : ''));
  console.log('سرور را ری‌استارت کن تا توکن تازه خوانده شود.');
}

main().catch(e => { console.error('خطای پیش‌بینی‌نشده:', e.message); process.exit(1); });
