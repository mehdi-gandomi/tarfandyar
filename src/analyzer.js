'use strict';
/** تحلیل‌گر آفلاین/قانون‌محور: بدون هیچ کلیدی از متن، کپشن و ترنسکریپت استخراج می‌کند. */
const CATEGORIES = [
  { name: 'برنامه‌نویسی', keys: ['کد', 'برنامه', 'پکیج', 'فریم‌ورک', 'api', 'javascript', 'node', 'python', 'php', 'laravel', 'react', 'بک‌اند', 'فرانت', 'دیتابیس', 'git', 'سرور'] },
  { name: 'هوش مصنوعی', keys: ['هوش مصنوعی', 'llm', 'پرامپت', 'chatgpt', 'claude', 'مدل زبانی', 'ai', 'ایجنت', 'rag', 'امبدینگ'] },
  { name: 'ابزار و نرم‌افزار', keys: ['ابزار', 'نرم‌افزار', 'اپلیکیشن', 'vs code', 'ویندوز', 'میانبر', 'افزونه', 'extension'] },
  { name: 'طراحی و UI', keys: ['طراحی', 'ui', 'ux', 'رنگ', 'فونت', 'فیگما', 'figma', 'رابط کاربری'] },
  { name: 'کسب‌وکار و فروش', keys: ['فروش', 'مشتری', 'بازاریابی', 'اینستاگرام', 'پیج', 'تبلیغ', 'کسب‌وکار', 'قیمت', 'سفارش'] },
  { name: 'آموزش و یادگیری', keys: ['آموزش', 'یادگیری', 'دوره', 'کتاب', 'مطالعه'] },
  { name: 'ایده و یادداشت', keys: ['ایده', 'یادداشت', 'برنامه‌ریزی'] },
];
const KNOWN_TOOLS = ['BullMQ','Redis','Node.js','React','Vue','Laravel','Filament','Docker','Git','GitHub','VS Code','Figma','ChatGPT','Claude','OpenAI','AvalAI','Ollama','Whisper','yt-dlp','ffmpeg','Tailwind','TypeScript','Python','PostgreSQL','SQLite','MongoDB','Telegram','Instagram','WordPress','Notion','Obsidian','n8n','Make','Zapier'];

function extractLinks(text) {
  return [...new Set((String(text || '').match(/https?:\/\/[^\s<>"'»)]+/g) || []).map(u => u.replace(/[.,،؛]+$/, '')))];
}
function extractHashtags(text) {
  return [...new Set((String(text || '').match(/#[\p{L}\p{N}_]+/gu) || []).map(h => h.slice(1)))];
}
function itemText(item) {
  return [item.title, item.caption, item.transcript, item.rawText,
    item.leadMagnet ? item.leadMagnet.dmText : ''].filter(Boolean).join('\n');
}
function detectCategory(text) {
  const low = text.toLowerCase();
  let best = null, bestScore = 0;
  for (const c of CATEGORIES) {
    const score = c.keys.reduce((s, k) => s + (low.includes(k.toLowerCase()) ? 1 : 0), 0);
    if (score > bestScore) { bestScore = score; best = c.name; }
  }
  return best || 'عمومی';
}
function detectTools(text) {
  const low = text.toLowerCase();
  return KNOWN_TOOLS.filter(t => low.includes(t.toLowerCase()));
}
function sentences(text) {
  return String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!؟?。])\s+|\n+/).map(s => s.trim()).filter(s => s.length > 12);
}
function extractSteps(text) {
  const lines = String(text || '').split(/\n+/).map(l => l.trim()).filter(Boolean);
  const numbered = lines.filter(l => /^([0-9۰-۹]+[.)\-–]|[-•*])\s+/.test(l))
    .map(l => l.replace(/^([0-9۰-۹]+[.)\-–]|[-•*])\s+/, ''));
  if (numbered.length >= 2) return numbered.slice(0, 8);
  return sentences(text).slice(1, 5);
}

function analyzeOffline(item) {
  const text = itemText(item);
  const links = [...new Set([...(item.links || []), ...extractLinks(text),
    ...(item.leadMagnet && item.leadMagnet.links ? item.leadMagnet.links : [])])];
  const tags = [...new Set([...(item.tags || []), ...extractHashtags(text)])].slice(0, 10);
  const sents = sentences(text);
  const firstLine = (item.title || text.split('\n').find(l => l.trim()) || 'بدون عنوان').trim();
  const title = firstLine.replace(/#\S+/g, '').trim().slice(0, 90) || 'بدون عنوان';
  const summary = (sents.slice(0, 2).join(' ') || text.slice(0, 220) || 'متن کافی برای خلاصه وجود ندارد؛ کپشن یا ترنسکریپت را اضافه کن.').slice(0, 400);
  const category = detectCategory(text);
  const tools = detectTools(text);
  const confidence = Math.min(0.9, 0.35 + Math.min(text.length, 1200) / 2000 + (tools.length ? 0.08 : 0));
  return {
    title, summary,
    practicalTip: sents.find(s => /(حتماً|حتما|نکته|مراقب|به جای|اول|قبل از)/.test(s)) || sents[1] || 'نکتهٔ عملی مشخصی در متن پیدا نشد؛ بعد از دیدن ویدیو خودت اضافه‌اش کن.',
    steps: extractSteps(text),
    tools, links, category, tags,
    nextAction: tools.length ? `ابزار ${tools[0]} را در یک نمونهٔ کوچک تست کن و نتیجه را یادداشت کن.` : 'این مورد را یک بار عملی تست کن و نتیجه را در پنل ثبت کن.',
    confidence: Number(confidence.toFixed(2)),
    mode: 'offline', model: 'offline-rules', analyzedAt: new Date().toISOString(),
    usage: { promptTokens: 0, completionTokens: 0, estimatedCostUsd: 0 },
  };
}

module.exports = { analyzeOffline, extractLinks, extractHashtags, detectCategory, detectTools, CATEGORIES };
