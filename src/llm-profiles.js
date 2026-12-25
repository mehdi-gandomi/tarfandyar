'use strict';
/** مدیریت پروفایل‌های LLM از پنل.
 * کلید API هرگز به مرورگر برگردانده نمی‌شود و در فایل داده فقط رمزگذاری‌شده
 * (AES-256-GCM) می‌نشیند. اگر پروفایل فعال پنل تنظیم نشده باشد، تنظیمات .env
 * مثل قبل استفاده می‌شود؛ اگر هیچ‌کدام نباشد تحلیل آفلاین است. */
const crypto = require('crypto');

const LLM_PRESETS = [
  { id: 'avalai', name: 'AvalAI', baseUrl: 'https://api.avalai.ir/v1', model: 'deepseek-flash', inputPrice: 0.15, outputPrice: 0.6, note: 'شروع پیشنهادی؛ پرداخت ریالی' },
  { id: '1xai', name: '1xAI', baseUrl: 'https://1xai.ir/v1', model: 'claude-haiku-4-5', inputPrice: 0, outputPrice: 0, note: 'ایرانی؛ مدل/قیمت را در داشبورد چک کن' },
  { id: 'gapgpt', name: 'GapGPT', baseUrl: 'https://api.gapgpt.ir/v1', model: '', inputPrice: 0, outputPrice: 0, note: 'ایرانی؛ شناسهٔ مدل را از داشبورد بردار' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', inputPrice: 0, outputPrice: 0, note: 'free tier خارجی' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/free', inputPrice: 0, outputPrice: 0, note: 'مدل‌های :free هم دارد' },
  { id: 'nvidia', name: 'NVIDIA NIM', baseUrl: 'https://integrate.api.nvidia.com/v1', model: 'meta/llama-3.1-8b-instruct', inputPrice: 0, outputPrice: 0, note: 'شناسهٔ مدل را از کاتالوگ چک کن' },
  { id: 'gemini', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite', inputPrice: 0, outputPrice: 0, note: 'لایهٔ OpenAI-compatible گوگل' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', inputPrice: 0, outputPrice: 0, note: 'مستقیم؛ پرداخت دلاری' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: '', inputPrice: 0, outputPrice: 0, note: 'شناسهٔ مدل را خودت انتخاب کن' },
  { id: 'ollama', name: 'Ollama محلی', baseUrl: 'http://host.docker.internal:11434/v1', model: 'llama3.1', inputPrice: 0, outputPrice: 0, note: 'از داخل Docker؛ بدون Docker آدرس localhost:11434 است و کلید لازم ندارد' },
  { id: 'custom', name: 'سفارشی / گیت‌وی دیگر', baseUrl: '', model: '', inputPrice: 0, outputPrice: 0, note: 'هر سرویس OpenAI-compatible' },
];

function cleanText(v, max = 200) { return String(v ?? '').trim().slice(0, max); }
function cleanPrice(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 100000) : 0;
}
function normalizeBaseUrl(raw) {
  const value = cleanText(raw, 500).replace(/\/+$/, '');
  if (!value) throw new Error('آدرس پایهٔ API لازم است');
  let u;
  try { u = new URL(value); } catch { throw new Error('آدرس پایهٔ API معتبر نیست'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('آدرس پایه باید http یا https باشد');
  if (u.username || u.password) throw new Error('کلید یا رمز را داخل آدرس API نگذار');
  if (u.search || u.hash) throw new Error('آدرس پایه نباید query یا fragment داشته باشد');
  return u.toString().replace(/\/+$/, '');
}

function normalizeProfileInput(input = {}, existing = null) {
  const preset = LLM_PRESETS.find(p => p.id === input.provider) || null;
  const name = cleanText(input.name || (existing && existing.name) || (preset && preset.name) || 'LLM', 80);
  const provider = cleanText(input.provider || (existing && existing.provider) || 'custom', 40);
  const baseUrl = normalizeBaseUrl(input.baseUrl ?? (existing && existing.baseUrl) ?? (preset && preset.baseUrl) ?? '');
  const model = cleanText(input.model ?? (existing && existing.model) ?? (preset && preset.model) ?? '', 160);
  if (!model) throw new Error('شناسهٔ مدل لازم است');
  return {
    name,
    provider,
    baseUrl,
    model,
    visionModel: cleanText(input.visionModel ?? (existing && existing.visionModel) ?? '', 160),
    inputPrice: cleanPrice(input.inputPrice ?? (existing && existing.inputPrice) ?? (preset && preset.inputPrice) ?? 0),
    outputPrice: cleanPrice(input.outputPrice ?? (existing && existing.outputPrice) ?? (preset && preset.outputPrice) ?? 0),
  };
}

function keyBytes(secret) {
  return crypto.createHash('sha256').update(String(secret || '')).digest();
}
function encryptApiKey(apiKey, secret) {
  if (!apiKey) return null;
  if (!secret) throw new Error('سکرت رمزگذاری تنظیمات LLM در دسترس نیست');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(secret), iv);
  const data = Buffer.concat([cipher.update(String(apiKey), 'utf8'), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}
function decryptApiKey(cipherText, secret) {
  if (!cipherText || !secret) return '';
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm', keyBytes(secret), Buffer.from(cipherText.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(cipherText.tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(cipherText.data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch { return ''; }
}

function publicProfile(profile, activeId, secret) {
  const hasApiKey = !!decryptApiKey(profile.apiKeyCipher, secret);
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    baseUrl: profile.baseUrl,
    model: profile.model,
    visionModel: profile.visionModel || '',
    inputPrice: profile.inputPrice || 0,
    outputPrice: profile.outputPrice || 0,
    hasApiKey,
    keyUnavailable: !!profile.apiKeyCipher && !hasApiKey,
    active: profile.id === activeId,
    lastTest: profile.lastTest || null,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

function envProfile(env = {}) {
  const baseUrl = String(env.LLM_BASE_URL || '').replace(/\/+$/, '');
  const model = String(env.LLM_MODEL || '');
  return {
    source: 'env',
    configured: !!(baseUrl && env.LLM_API_KEY && model),
    baseUrl: baseUrl || null,
    model: model || null,
    visionModel: env.VISION_MODEL || null,
    hasApiKey: !!env.LLM_API_KEY,
  };
}

/** محیط مؤثر برای تحلیل: پروفایل فعال پنل اول، بعد .env. */
function resolveLlmEnv(store, env = process.env) {
  const settings = store && store.getLlmSettings ? store.getLlmSettings() : { profiles: [], activeProfileId: null };
  const active = settings.profiles.find(p => p.id === settings.activeProfileId) || null;
  if (active) {
    const apiKey = decryptApiKey(active.apiKeyCipher, store.llmSecret);
    // Ollama محلی کلید نمی‌خواهد؛ برای بقیه بدون کلید سراغ env می‌رویم.
    if (apiKey || active.provider === 'ollama') {
      return {
        ...env,
        LLM_BASE_URL: active.baseUrl,
        LLM_API_KEY: apiKey || 'ollama',
        LLM_MODEL: active.model,
        VISION_MODEL: active.visionModel || '',
        LLM_INPUT_PRICE_PER_1M: String(active.inputPrice || 0),
        LLM_OUTPUT_PRICE_PER_1M: String(active.outputPrice || 0),
        _llmSource: 'panel',
        _llmProfileId: active.id,
        _llmProfileName: active.name,
      };
    }
  }
  return { ...env, _llmSource: envProfile(env).configured ? 'env' : 'offline' };
}

function publicLlmSettings(store, env = process.env) {
  const settings = store.getLlmSettings();
  const effective = resolveLlmEnv(store, env);
  const active = settings.profiles.find(p => p.id === settings.activeProfileId) || null;
  return {
    presets: LLM_PRESETS,
    profiles: settings.profiles.map(p => publicProfile(p, settings.activeProfileId, store.llmSecret)),
    activeProfileId: settings.activeProfileId,
    env: envProfile(env),
    effective: {
      source: effective._llmSource,
      profileId: effective._llmProfileId || null,
      profileName: effective._llmProfileName || null,
      configured: !!(effective.LLM_BASE_URL && effective.LLM_API_KEY && effective.LLM_MODEL),
      baseUrl: effective.LLM_BASE_URL || null,
      model: effective.LLM_MODEL || null,
      visionModel: effective.VISION_MODEL || null,
    },
    activeProfileUsable: !!active && effective._llmSource === 'panel',
  };
}

function safeError(error, apiKey) {
  let msg = String((error && error.message) || error || 'خطای نامشخص');
  if (apiKey) msg = msg.split(apiKey).join('<key>');
  return msg.slice(0, 300);
}

/** تست اتصال بدون افشای کلید. اول /models؛ اگر نبود، یک chat خیلی کوچک. */
async function testLlmConnection(config, fetchFn = fetch) {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const model = cleanText(config.model, 160);
  if (!model) throw new Error('شناسهٔ مدل لازم است');
  const apiKey = String(config.apiKey || '');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const started = Date.now();
  try {
    const res = await fetchFn(`${baseUrl}/models`, { method: 'GET', headers });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const models = Array.isArray(data.data) ? data.data.map(m => m && m.id).filter(Boolean) : [];
      if (models.length && !models.includes(model)) {
        return {
          ok: false, method: 'models', latencyMs: Date.now() - started, modelCount: models.length,
          message: `اتصال برقرار است ولی مدل «${model}» در فهرست ${models.length} مدل ارائه‌دهنده پیدا نشد.`,
        };
      }
      return {
        ok: true, method: 'models', latencyMs: Date.now() - started, modelCount: models.length || null,
        message: models.length ? `اتصال و مدل تأیید شد (${models.length} مدل در فهرست).` : 'اتصال برقرار است.',
      };
    }
    if ([401, 403].includes(res.status)) {
      return { ok: false, method: 'models', latencyMs: Date.now() - started, message: `کلید یا دسترسی رد شد (HTTP ${res.status}).` };
    }
    // بعضی گیت‌وی‌ها /models ندارند؛ با یک درخواست chat کوچک مطمئن می‌شویم.
    const chat = await fetchFn(`${baseUrl}/chat/completions`, {
      method: 'POST', headers,
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, temperature: 0 }),
    });
    if (chat.ok) {
      return { ok: true, method: 'chat', latencyMs: Date.now() - started, message: 'اتصال و مدل با درخواست آزمایشی تأیید شد.' };
    }
    return {
      ok: false, method: 'chat', latencyMs: Date.now() - started,
      message: `تست اتصال ناموفق بود (HTTP ${chat.status}). آدرس، مدل و کلید را چک کن.`,
    };
  } catch (e) {
    return { ok: false, method: 'network', latencyMs: Date.now() - started, message: 'اتصال شبکه برقرار نشد: ' + safeError(e, apiKey) };
  }
}

module.exports = {
  LLM_PRESETS, normalizeProfileInput, normalizeBaseUrl,
  encryptApiKey, decryptApiKey, publicProfile, publicLlmSettings,
  resolveLlmEnv, testLlmConnection,
};
