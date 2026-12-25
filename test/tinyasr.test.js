'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { transcribeConfig, transcribeFile } = require('../src/transcribe');

test('TinyASR: تنظیم فارسی/انگلیسی و اجرای CLI محلی با ffmpeg', async (t) => {
  if (process.platform === 'win32') return t.skip('fake executable test is POSIX-only');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-tinyasr-'));
  const media = path.join(dir, 'reel.mp4');
  fs.writeFileSync(media, 'fake-media');
  const ffmpeg = path.join(dir, 'ffmpeg');
  const tinyasr = path.join(dir, 'tarfandyar-tinyasr');
  fs.writeFileSync(ffmpeg, `#!/usr/bin/env node\nconst fs=require('fs');fs.writeFileSync(process.argv.at(-1),'wav');\n`);
  fs.writeFileSync(tinyasr, `#!/usr/bin/env node\nconst a=process.argv.slice(2);if(!a.includes('--context-caption'))process.exit(2);console.log(JSON.stringify({ok:true,language:'fa',text:'متن فارسی تست',words:[{text:'متن',start:0,end:0.5,join:false}],audioSeconds:2,elapsedMs:100}));\n`);
  fs.chmodSync(ffmpeg, 0o755);
  fs.chmodSync(tinyasr, 0o755);
  const env = {
    TRANSCRIBE_PROVIDER: 'tinyasr', TRANSCRIBE_LANGUAGE: 'fa',
    TINYASR_BIN: tinyasr, TINYASR_MODEL: '/models/fa.tzf',
    TINYASR_MODEL_EN: '/models/en-ru-uk.tzf', TINYASR_VAD: '/models/silero_vad.onnx',
    FFMPEG_PATH: ffmpeg,
  };
  assert.equal(transcribeConfig(env).configured, true);
  assert.equal(transcribeConfig({ ...env, TRANSCRIBE_LANGUAGE: 'en' }).model, '/models/en-ru-uk.tzf');
  const result = await transcribeFile(media, env, fetch, { contextCaption: 'کپشن تست' });
  assert.equal(result.ok, true);
  assert.equal(result.provider, 'tinyasr');
  assert.equal(result.transcript, 'متن فارسی تست');
  assert.equal(result.words.length, 1);
});
