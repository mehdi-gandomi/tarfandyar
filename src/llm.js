'use strict';
/** کلاینت OpenAI-compatible: فقط با env قابل تعویض بین AvalAI / OpenAI / Claude-gateway / Groq و… */
const { analyzeOffline } = require('./analyzer');

function llmConfig(env = process.env) {
  return {
    baseUrl: (env.LLM_BASE_URL || '').replace(/\/+$/, ''),
    apiKey: env.LLM_API_KEY || '',
    model: env.LLM_MODEL || '',
    visionModel: env.VISION_MODEL || '',
    inputPrice: Number(env.LLM_INPUT_PRICE_PER_1M || 0.15),   // پیش‌فرض: نرخ مدل ارزان، فقط برای برآورد
    outputPrice: Number(env.LLM_OUTPUT_PRICE_PER_1M || 0.6),
  };
}
function llmConfigured(env) { const c = llmConfig(env); return !!(c.baseUrl && c.apiKey && c.model); }

const SYSTEM = `تو تحلیل‌گر «ترفند‌یار» هستی. محتوای یک پست/ریل/دایرکت اینستاگرام را می‌گیری و فقط یک JSON معتبر برمی‌گردانی، بدون هیچ متن اضافه.
اسکیما: {"title":"عنوان کوتاه فارسی","summary":"خلاصهٔ ۲ تا ۳ جمله‌ای","practicalTip":"نکتهٔ عملی اصلی","steps":["مرحله ۱","مرحله ۲"],"tools":["نام ابزار یا پکیج"],"links":["https://..."],"category":"یکی از: برنامه‌نویسی|هوش مصنوعی|ابزار و نرم‌افزار|طراحی و UI|کسب‌وکار و فروش|آموزش و یادگیری|ایده و یادداشت|عمومی","tags":["تگ"],"nextAction":"اقدام بعدی مشخص برای کاربر","confidence":0.0}
قواعد: چیزی را که در محتوا نیست اختراع نکن؛ اگر ادعایی نیاز به بررسی دارد در summary بگو. لینک‌ها را فقط از متن بردار.`;

function validateAnalysis(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('خروجی مدل JSON معتبر نیست');
  const str = v => (typeof v === 'string' ? v : '');
  const arr = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);
  const out = {
    title: str(obj.title).slice(0, 120), summary: str(obj.summary).slice(0, 1200),
    practicalTip: str(obj.practicalTip).slice(0, 600), steps: arr(obj.steps).slice(0, 10),
    tools: arr(obj.tools).slice(0, 12), links: arr(obj.links).filter(l => /^https?:\/\//.test(l)),
    category: str(obj.category) || 'عمومی', tags: arr(obj.tags).slice(0, 10),
    nextAction: str(obj.nextAction).slice(0, 400),
    confidence: Math.max(0, Math.min(1, Number(obj.confidence) || 0.5)),
  };
  if (!out.title || !out.summary) throw new Error('خروجی مدل عنوان یا خلاصه ندارد');
  return out;
}

async function analyzeWithLlm(item, env = process.env, fetchFn = fetch) {
  const cfg = llmConfig(env);
  if (!llmConfigured(env)) return analyzeOffline(item);
  const content = [
    item.sourceUrl ? `لینک منبع: ${item.sourceUrl}` : '',
    item.author ? `نویسنده: ${item.author}` : '',
    item.title ? `عنوان: ${item.title}` : '',
    item.caption ? `کپشن:\n${item.caption}` : '',
    item.transcript ? `متن ویدیو (ترنسکریپت):\n${item.transcript}` : '',
    item.rawText ? `متن:\n${item.rawText}` : '',
    item.leadMagnet ? `متن دایرکت:\n${item.leadMagnet.dmText || ''}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 24000);
  const res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model, temperature: 0.2,
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }],
    }),
  });
  if (!res.ok) throw new Error(`LLM پاسخ خطا داد: HTTP ${res.status}`);
  const data = await res.json();
  const raw = data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
  const jsonText = String(raw).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = validateAnalysis(JSON.parse(jsonText));
  const usage = data.usage || {};
  const promptTokens = usage.prompt_tokens || 0;
  const completionTokens = usage.completion_tokens || 0;
  return {
    ...parsed, mode: 'llm', model: cfg.model, analyzedAt: new Date().toISOString(),
    usage: {
      promptTokens, completionTokens,
      estimatedCostUsd: Number(((promptTokens * cfg.inputPrice + completionTokens * cfg.outputPrice) / 1e6).toFixed(6)),
    },
  };
}

module.exports = { analyzeWithLlm, validateAnalysis, llmConfig, llmConfigured };
