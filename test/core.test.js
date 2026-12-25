'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store, normalizeUrl } = require('../src/store');
const { analyzeOffline, extractLinks, extractHashtags } = require('../src/analyzer');
const { validateAnalysis, analyzeWithLlm } = require('../src/llm');
const { draftFromItems, draftToMarkdownFile } = require('../src/blog');
const { parseTelegramUpdate, parseInstagramWebhook } = require('../src/webhooks');

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-'));
  return new Store(path.join(dir, 'db.json'), { seed: false });
}

test('تحلیل آفلاین لینک، هشتگ، ابزار و دسته استخراج می‌کند', () => {
  const a = analyzeOffline({
    title: 'صف با BullMQ', caption: 'با Redis صف بساز #nodejs https://example.com/docs',
    transcript: 'اول Redis را بالا بیاور. بعد worker جدا تعریف کن. حتماً برای هر job سقف تلاش بگذار.',
    rawText: '', links: [], tags: [],
  });
  assert.equal(a.mode, 'offline');
  assert.equal(a.category, 'برنامه‌نویسی');
  assert.ok(a.tools.includes('BullMQ') && a.tools.includes('Redis'));
  assert.ok(a.links.includes('https://example.com/docs'));
  assert.ok(a.tags.includes('nodejs'));
  assert.ok(a.summary.length > 10 && a.confidence > 0);
});

test('استخراج لینک و هشتگ فارسی', () => {
  assert.deepEqual(extractLinks('ببین https://a.ir/x و https://b.com/y.'), ['https://a.ir/x', 'https://b.com/y']);
  assert.deepEqual(extractHashtags('#ترفند #nodejs'), ['ترفند', 'nodejs']);
});

test('dedupe با URL نرمال‌شده (utm و www و اسلش)', () => {
  const s = tmpStore();
  const first = s.createItem({ sourceUrl: 'https://www.instagram.com/reel/ABC123/?igsh=xyz' });
  const second = s.createItem({ sourceUrl: 'https://instagram.com/reels/ABC123?utm_source=share' });
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(s.data.items.length, 1);
  assert.equal(normalizeUrl('https://www.example.com/a/'), 'https://example.com/a');
});

test('جستجو، فیلتر، وضعیت و آمار', () => {
  const s = tmpStore();
  const a = s.createItem({ title: 'ترفند نود', rawText: 'صف BullMQ' }).item;
  s.createItem({ title: 'ترفند رنگ', rawText: 'قانون رنگ UI' }).item;
  s.updateItem(a.id, { category: 'برنامه‌نویسی', status: 'done', favorite: true, publishStatus: 'candidate' });
  assert.equal(s.listItems({ q: 'bullmq' }).length, 1);
  assert.equal(s.listItems({ category: 'برنامه‌نویسی' }).length, 1);
  assert.equal(s.listItems({ status: 'done' }).length, 1);
  assert.equal(s.listItems({ favorite: '1' }).length, 1);
  const st = s.stats();
  assert.equal(st.total, 2); assert.equal(st.done, 1); assert.equal(st.candidates, 1);
  assert.throws(() => s.updateItem(a.id, { status: 'bogus' }));
});

test('تولید پیش‌نویس بلاگ از یک آیتم و ترکیب چند آیتم با ذکر منبع', () => {
  const s = tmpStore();
  const mk = (title, author) => {
    const { item } = s.createItem({ title, author, sourceUrl: 'https://www.instagram.com/reel/' + title.length + 'XYZ/' });
    return s.updateItem(item.id, { analysis: analyzeOffline({ title, caption: 'نکتهٔ ' + title, transcript: '', rawText: '', links: [], tags: ['ترفند'] }) });
  };
  const i1 = mk('ترفند اول', 'page.one'), i2 = mk('ترفند دوم', 'page.two');
  const single = draftFromItems([i1]);
  assert.ok(single.bodyMarkdown.includes('منبع الهام'));
  assert.ok(single.slug.length >= 3);
  const combined = draftFromItems([i1, i2]);
  assert.ok(combined.title.includes('۲') || combined.title.includes('2'));
  assert.equal(combined.sources.length, 2);
  const md = draftToMarkdownFile({ ...combined, status: 'draft' });
  assert.ok(md.startsWith('---') && md.includes('slug:'));
});

test('پارس وبهوک اینستا: ig_reel و ig_post و متن دایرکت', () => {
  const body = { entry: [{ messaging: [
    { sender: { id: '1' }, message: { mid: 'm1', attachments: [{ type: 'ig_reel', payload: { url: 'https://www.instagram.com/reel/XYZ/', title: 'کپشن ریل', id: '99' } }] } },
    { sender: { id: '1' }, message: { mid: 'm2', attachments: [{ type: 'ig_post', payload: { url: 'https://www.instagram.com/p/ABC/', title: 'کپشن پست', ig_post_media_id: '123' } }] } },
    { sender: { id: '1' }, message: { mid: 'm3', text: 'لینک فایل: https://example.com/file.pdf' } },
    { sender: { id: '1' }, message: { mid: 'm4', is_echo: true, text: 'پیام خودمان' } },
  ] }] };
  const out = parseInstagramWebhook(body);
  assert.equal(out.length, 3);
  assert.equal(out[0].mediaType, 'reel');
  assert.equal(out[1].externalId, 'igmedia:123');
  assert.equal(out[2].sourceType, 'dm');
  assert.ok(out[2].leadMagnet.links.includes('https://example.com/file.pdf'));
});

test('پارس آپدیت تلگرام و فوروارد دایرکت', () => {
  const normal = parseTelegramUpdate({ message: { message_id: 5, chat: { id: 9 }, from: { username: 'mehdi' }, text: 'https://www.instagram.com/reel/ABC/ این رو ببین' } });
  assert.equal(normal.sourceType, 'telegram');
  assert.equal(normal.sourceUrl, 'https://www.instagram.com/reel/ABC/');
  const dm = parseTelegramUpdate({ message: { message_id: 6, chat: { id: 9 }, text: 'دایرکت: فایل اینجاست https://example.com/a.pdf' } });
  assert.equal(dm.sourceType, 'dm');
  assert.ok(dm.leadMagnet.links.length === 1);
  assert.equal(parseTelegramUpdate({}), null);
});

test('اعتبارسنجی خروجی LLM و مسیر OpenAI-compatible با fetch جعلی', async () => {
  assert.throws(() => validateAnalysis({ title: '' }));
  const ok = validateAnalysis({ title: 't', summary: 's', steps: ['a', 2], links: ['https://x.ir', 'javascript:bad'], confidence: 2 });
  assert.deepEqual(ok.steps, ['a']);
  assert.deepEqual(ok.links, ['https://x.ir']);
  assert.equal(ok.confidence, 1);

  let calledUrl = '', calledBody = null;
  const fakeFetch = async (url, opts) => {
    calledUrl = url; calledBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({
      choices: [{ message: { content: JSON.stringify({ title: 'عنوان', summary: 'خلاصه', practicalTip: 'نکته', steps: ['۱'], tools: [], links: [], category: 'عمومی', tags: [], nextAction: 'اقدام', confidence: 0.9 }) } }],
      usage: { prompt_tokens: 1000, completion_tokens: 200 },
    }) };
  };
  const env = { LLM_BASE_URL: 'https://api.avalai.ir/v1', LLM_API_KEY: 'test-key', LLM_MODEL: 'deepseek-flash' };
  const a = await analyzeWithLlm({ title: 'x', caption: 'y' }, env, fakeFetch);
  assert.equal(calledUrl, 'https://api.avalai.ir/v1/chat/completions');
  assert.equal(calledBody.model, 'deepseek-flash');
  assert.equal(a.mode, 'llm');
  assert.ok(a.usage.estimatedCostUsd > 0);
  const offline = await analyzeWithLlm({ title: 'x', caption: 'y' }, {}, fakeFetch);
  assert.equal(offline.mode, 'offline');
});

test('دو پروسس روی یک فایل: پنل و polling دادهٔ هم را می‌بینند و بازنویسی نمی‌کنند', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarfandyar-shared-'));
  const file = path.join(dir, 'db.json');
  const panel = new Store(file, { seed: false });
  const bot = new Store(file, { seed: false });
  const fromBot = bot.createItem({ title: 'از تلگرام', rawText: 'ترفند بات' }).item;
  assert.equal(panel.listItems({ q: 'تلگرام' }).length, 1);
  panel.createItem({ title: 'از پنل', rawText: 'ترفند پنل' });
  assert.equal(bot.listItems({}).length, 2);
  assert.ok(bot.getItem(fromBot.id));
  assert.equal(panel.stats().total, 2);
});
