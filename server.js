'use strict';
const path = require('path');
const { createApp, loadEnvFile } = require('./src/app');
loadEnvFile(path.join(__dirname, '.env'));
const port = Number(process.env.PORT || 4173);
const { server } = createApp();
server.listen(port, '0.0.0.0', () => {
  console.log(`ترفند‌یار آماده است: http://localhost:${port}`);
  console.log('مدیریت LLM از بخش تنظیمات پنل؛ پروفایل فعال پنل بر تنظیمات .env اولویت دارد.');
});
