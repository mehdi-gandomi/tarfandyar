'use strict';
const path = require('path');
const { createApp, loadEnvFile } = require('./src/app');
loadEnvFile(path.join(__dirname, '.env'));
const port = Number(process.env.PORT || 4173);
const { server } = createApp();
server.listen(port, '0.0.0.0', () => {
  console.log(`ترفند‌یار آماده است: http://localhost:${port}`);
  console.log(process.env.LLM_API_KEY ? `تحلیل با مدل ${process.env.LLM_MODEL || ''}` : 'حالت تحلیل آفلاین (بدون کلید LLM)');
});
