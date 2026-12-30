'use strict';
/** انتشار مستقیم مقاله روی سایت شخصی (GitHub Pages) از داخل ترفند‌یار.
 * سایت استاتیک می‌ماند؛ اینجا فقط فایل content/articles/<slug>.json در ریپوی
 * سایت ساخته/به‌روز/حذف می‌شود و build خودکار سایت (GitHub Actions) بقیه را انجام می‌دهد.
 * توکن GitHub هرگز در خطا یا پاسخ API نمی‌آید. */
const { decryptApiKey } = require('./llm-profiles');
const { llmConfig, llmConfigured } = require('./llm');

const DEFAULTS = {
  owner: 'mehdi-gandomi',
  repo: 'mehdi-gandomi.github.io',
  branch: 'main',
  domain: 'https://mgandomi.ir',
};

function clean(v, max = 200) { return String(v ?? '').trim().slice(0, max); }
function normalizeSitePublishSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    owner: clean(s.owner, 80) || DEFAULTS.owner,
    repo: clean(s.repo, 120) || DEFAULTS.repo,
    branch: clean(s.branch, 80) || DEFAULTS.branch,
    domain: (clean(s.domain, 200) || DEFAULTS.domain).replace(/\/+$/, ''),
    tokenCipher: s.tokenCipher && typeof s.tokenCipher === 'object' ? s.tokenCipher : null,
    lastTest: s.lastTest && typeof s.lastTest === 'object' ? s.lastTest : null,
  };
}
function resolveSitePublishConfig(store, env = process.env) {
  const saved = store && store.getSitePublishSettings ? store.getSitePublishSettings() : normalizeSitePublishSettings();
  const panelToken = decryptApiKey(saved.tokenCipher, store && store.llmSecret);
  return {
    owner: clean(env.SITE_GITHUB_OWNER, 80) || saved.owner,
    repo: clean(env.SITE_GITHUB_REPO, 120) || saved.repo,
    branch: clean(env.SITE_GITHUB_BRANCH, 80) || saved.branch,
    domain: (clean(env.SITE_DOMAIN, 200) || saved.domain).replace(/\/+$/, ''),
    token: panelToken || clean(env.SITE_GITHUB_TOKEN, 500),
    tokenSource: panelToken ? 'panel' : (env.SITE_GITHUB_TOKEN ? 'env' : null),
    apiBase: (clean(env.SITE_GITHUB_API_BASE_URL, 300) || 'https://api.github.com').replace(/\/+$/, ''),
    lastTest: saved.lastTest || null,
  };
}
function publicSitePublishSettings(store, env = process.env) {
  const cfg = resolveSitePublishConfig(store, env);
  return {
    owner: cfg.owner, repo: cfg.repo, branch: cfg.branch, domain: cfg.domain,
    hasToken: !!cfg.token, tokenSource: cfg.tokenSource, lastTest: cfg.lastTest,
  };
}

function safeError(cfg, message) {
  let out = String(message || 'خطای نامشخص');
  if (cfg && cfg.token) out = out.split(cfg.token).join('<token>');
  return out.slice(0, 400);
}
async function githubRequest(cfg, method, path, body, fetchFn = fetch) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'tarfandyar',
  };
  if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetchFn(`${cfg.apiBase}${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new Error('اتصال به GitHub برقرار نشد: ' + safeError(cfg, e && e.message));
  }
  let data = null;
  try { data = await res.json(); } catch { /* پاسخ خالی */ }
  return { status: res.status, ok: res.ok, data };
}
function githubError(cfg, r, action) {
  const detail = r.data && r.data.message ? r.data.message : `HTTP ${r.status}`;
  if (r.status === 401) return new Error(`${action} ناموفق بود: توکن GitHub معتبر نیست. توکن محدود تازه بساز و در تنظیمات انتشار وارد کن.`);
  if (r.status === 403) return new Error(`${action} ناموفق بود: توکن دسترسی نوشتن روی ریپوی سایت ندارد (${safeError(cfg, detail)}).`);
  if (r.status === 409 || r.status === 422) return new Error(`${action} ناموفق بود: فایل مقاله هم‌زمان عوض شده یا slug تکراری است (${safeError(cfg, detail)}). صفحه را تازه کن و دوباره تلاش کن.`);
  return new Error(`${action} ناموفق بود: ${safeError(cfg, detail)}`);
}
const repoPath = cfg => `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
const articlePath = slug => `content/articles/${slug}.json`;

async function testSitePublishConnection(cfg, fetchFn = fetch) {
  if (!cfg.token) return { ok: false, message: 'توکن GitHub تنظیم نشده؛ از تنظیمات انتشار واردش کن یا SITE_GITHUB_TOKEN را در .env بگذار.' };
  const repo = await githubRequest(cfg, 'GET', repoPath(cfg), undefined, fetchFn);
  if (!repo.ok) return { ok: false, message: githubError(cfg, repo, 'تست اتصال').message };
  const dir = await githubRequest(cfg, 'GET',
    `${repoPath(cfg)}/contents/content/articles?ref=${encodeURIComponent(cfg.branch)}`, undefined, fetchFn);
  if (!dir.ok) return { ok: false, message: githubError(cfg, dir, 'خواندن پوشهٔ مقاله‌ها').message };
  const count = Array.isArray(dir.data) ? dir.data.filter(x => x.name.endsWith('.json')).length : 0;
  return { ok: true, message: `اتصال به ${cfg.owner}/${cfg.repo} برقرار است؛ ${count} مقاله در سایت پیدا شد.`, articleCount: count };
}

function cleanBody(markdown, title) {
  let body = String(markdown || '').replace(/<!--[\s\S]*?-->/g, '').trim();
  const lines = body.split(/\r?\n/);
  if (lines.length && /^#\s+/.test(lines[0])) {
    const h1 = lines[0].replace(/^#\s+/, '').trim();
    if (!title || h1 === String(title).trim()) lines.shift();
    body = lines.join('\n').trim();
  }
  return body;
}
function readTimeOf(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}
function articleFromDraft(draft, date = new Date()) {
  const slug = clean(draft && draft.slug, 90).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('slug مقاله باید فقط حروف انگلیسی کوچک، عدد و خط تیره باشد؛ مثل redis-queue-tips.');
  }
  const title = clean(draft.title, 180);
  const excerpt = clean(draft.excerpt || draft.metaDescription, 300);
  const body = cleanBody(draft.bodyMarkdown, title);
  if (!title) throw new Error('عنوان مقاله لازم است.');
  if (!excerpt) throw new Error('خلاصهٔ مقاله لازم است.');
  if (body.length < 80) throw new Error('متن مقاله خیلی کوتاه است؛ اول بازنویسی AI بزن یا متن را کامل کن.');
  const day = (date instanceof Date ? date : new Date(date)).toISOString().slice(0, 10);
  const article = { slug, date: day, readTime: readTimeOf(body), fa: { title, excerpt, body } };
  const enTitle = clean(draft.enTitle, 180);
  const enBody = cleanBody(draft.enBodyMarkdown, enTitle);
  if (enTitle && enBody) {
    article.en = { title: enTitle, excerpt: clean(draft.enExcerpt, 300) || excerpt, body: enBody };
    article.readTime = Math.max(article.readTime, readTimeOf(enBody));
  }
  return article;
}
function liveUrl(cfg, slug, lang = 'fa') {
  return `${cfg.domain}/${lang === 'fa' ? 'fa/' : ''}blog/${slug}/`;
}

async function getArticleFile(cfg, slug, fetchFn) {
  const r = await githubRequest(cfg, 'GET',
    `${repoPath(cfg)}/contents/${articlePath(slug)}?ref=${encodeURIComponent(cfg.branch)}`, undefined, fetchFn);
  if (r.status === 404) return null;
  if (!r.ok) throw githubError(cfg, r, 'خواندن مقالهٔ سایت');
  return r.data;
}

async function publishDraftToSite({ store, env = process.env, fetchFn = fetch, draft, date = new Date() }) {
  const cfg = resolveSitePublishConfig(store, env);
  if (!cfg.token) throw new Error('توکن GitHub تنظیم نشده؛ در تنظیمات ← انتشار روی mgandomi.ir واردش کن.');
  const article = articleFromDraft(draft, date);
  const path = articlePath(article.slug);
  const existing = await getArticleFile(cfg, article.slug, fetchFn);
  if (existing && draft.publishPath !== path) {
    throw new Error(`slug «${article.slug}» قبلاً روی سایت هست. slug دیگری انتخاب کن تا مقالهٔ قبلی بازنویسی نشود.`);
  }
  const payload = {
    message: `${existing ? 'به‌روزرسانی' : 'انتشار'} مقالهٔ «${article.fa.title}» با ترفند‌یار`,
    content: Buffer.from(JSON.stringify(article, null, 2) + '\n', 'utf8').toString('base64'),
    branch: cfg.branch,
  };
  if (existing && existing.sha) payload.sha = existing.sha;
  const r = await githubRequest(cfg, 'PUT', `${repoPath(cfg)}/contents/${path}`, payload, fetchFn);
  if (!r.ok) throw githubError(cfg, r, 'انتشار مقاله');
  const commitSha = r.data && r.data.commit && r.data.commit.sha ? r.data.commit.sha : '';
  const updated = store.updateDraft(draft.id, {
    status: 'published', scheduledAt: null, publishedAt: new Date().toISOString(),
    publishPath: path, publishCommitSha: commitSha, publishUrl: liveUrl(cfg, article.slug),
    lastPublishError: '',
  });
  (updated.itemIds || []).forEach(id => {
    if (store.getItem(id)) store.updateItem(id, { publishStatus: 'published' });
  });
  return { draft: updated, article, commitSha, url: liveUrl(cfg, article.slug), updated: !!existing };
}

async function unpublishDraftFromSite({ store, env = process.env, fetchFn = fetch, draft }) {
  const cfg = resolveSitePublishConfig(store, env);
  if (!cfg.token) throw new Error('توکن GitHub تنظیم نشده؛ در تنظیمات انتشار واردش کن.');
  const article = articleFromDraft(draft);
  const existing = await getArticleFile(cfg, article.slug, fetchFn);
  if (!existing) {
    const updated = store.updateDraft(draft.id, { status: 'draft', publishedAt: null, publishUrl: '', lastPublishError: '' });
    return { draft: updated, removed: false };
  }
  const r = await githubRequest(cfg, 'DELETE', `${repoPath(cfg)}/contents/${articlePath(article.slug)}`, {
    message: `برداشتن مقالهٔ «${article.fa.title}» از سایت با ترفند‌یار`,
    sha: existing.sha, branch: cfg.branch,
  }, fetchFn);
  if (!r.ok) throw githubError(cfg, r, 'برداشتن مقاله');
  const updated = store.updateDraft(draft.id, {
    status: 'draft', publishedAt: null, publishUrl: '', publishCommitSha: '', lastPublishError: '',
  });
  (updated.itemIds || []).forEach(id => {
    if (store.getItem(id)) store.updateItem(id, { publishStatus: 'draft' });
  });
  return { draft: updated, removed: true };
}

async function draftPublishStatus({ store, env = process.env, fetchFn = fetch, draft }) {
  const cfg = resolveSitePublishConfig(store, env);
  const slug = clean(draft.slug, 90).toLowerCase();
  const file = slug ? await getArticleFile(cfg, slug, fetchFn) : null;
  let live = false;
  if (file) {
    try {
      const res = await fetchFn(liveUrl(cfg, slug), { method: 'GET' });
      live = !!res.ok;
    } catch { live = false; }
  }
  return {
    inRepo: !!file, live, url: liveUrl(cfg, slug),
    state: !file ? 'not_published' : live ? 'live' : 'waiting_build',
  };
}

async function listSiteArticles({ store, env = process.env, fetchFn = fetch }) {
  const cfg = resolveSitePublishConfig(store, env);
  const r = await githubRequest(cfg, 'GET',
    `${repoPath(cfg)}/contents/content/articles?ref=${encodeURIComponent(cfg.branch)}`, undefined, fetchFn);
  if (!r.ok) throw githubError(cfg, r, 'خواندن مقاله‌های سایت');
  const files = (Array.isArray(r.data) ? r.data : []).filter(x => x.name.endsWith('.json')).slice(0, 40);
  const articles = await Promise.all(files.map(async file => {
    const slug = file.name.replace(/\.json$/, '');
    try {
      const one = await getArticleFile(cfg, slug, fetchFn);
      const parsed = JSON.parse(Buffer.from(one.content || '', 'base64').toString('utf8'));
      return {
        slug, title: (parsed.fa && parsed.fa.title) || (parsed.en && parsed.en.title) || slug,
        excerpt: (parsed.fa && parsed.fa.excerpt) || '', date: parsed.date || '',
        url: liveUrl(cfg, slug),
      };
    } catch { return { slug, title: slug, excerpt: '', date: '', url: liveUrl(cfg, slug) }; }
  }));
  return articles.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function validateRewrite(obj, includeEnglish) {
  if (!obj || typeof obj !== 'object') throw new Error('خروجی بازنویسی JSON معتبر نیست');
  const out = {
    title: clean(obj.title, 180),
    slug: clean(obj.slug, 90).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''),
    excerpt: clean(obj.excerpt, 300),
    metaDescription: clean(obj.metaDescription || obj.excerpt, 300),
    bodyMarkdown: String(obj.bodyMarkdown || '').trim(),
    enTitle: '', enExcerpt: '', enBodyMarkdown: '',
  };
  if (!out.title || !out.slug || !out.excerpt || out.bodyMarkdown.length < 80) {
    throw new Error('خروجی بازنویسی ناقص است؛ دوباره تلاش کن یا مدل قوی‌تری انتخاب کن.');
  }
  if (includeEnglish && obj.en && typeof obj.en === 'object') {
    out.enTitle = clean(obj.en.title, 180);
    out.enExcerpt = clean(obj.en.excerpt, 300);
    out.enBodyMarkdown = String(obj.en.bodyMarkdown || '').trim();
  }
  return out;
}

async function rewriteDraftWithLlm({ draft, items, env = process.env, fetchFn = fetch, includeEnglish = false }) {
  const cfg = llmConfig(env);
  if (!llmConfigured(env)) {
    throw new Error('LLM فعالی تنظیم نشده؛ از تنظیمات یک پروفایل LLM فعال کن یا کلید را در .env بگذار. پیش‌نویس فعلی دست نخورده ماند.');
  }
  const sources = (items || []).map((item, i) => {
    const a = item.analysis || {};
    return [
      `## منبع ${i + 1}`,
      item.sourceUrl ? `لینک: ${item.sourceUrl}` : '',
      item.author ? `نویسنده: @${String(item.author).replace(/^@/, '')}` : '',
      a.title || item.title ? `عنوان: ${a.title || item.title}` : '',
      a.summary ? `خلاصه: ${a.summary}` : '',
      a.practicalTip ? `نکتهٔ عملی: ${a.practicalTip}` : '',
      a.steps && a.steps.length ? `مراحل:\n${a.steps.map((s, j) => `${j + 1}. ${s}`).join('\n')}` : '',
      a.tools && a.tools.length ? `ابزارها: ${a.tools.join('، ')}` : '',
      item.caption ? `کپشن:\n${item.caption}` : '',
      item.transcript ? `متن ویدیو:\n${item.transcript}` : '',
      item.rawText ? `متن:\n${item.rawText}` : '',
    ].filter(Boolean).join('\n');
  }).join('\n\n').slice(0, 28000);
  const system = `تو نویسندهٔ بلاگ شخصی مهدی گندمی هستی. از ترفندهای جمع‌شده یک مقالهٔ فارسی طبیعی و انسانی بنویس، نه ترجمهٔ ماشینی و نه کپی کپشن.
فقط JSON معتبر برگردان: {"title":"...","slug":"english-slug","excerpt":"...","metaDescription":"...","bodyMarkdown":"..."}${includeEnglish ? ' و کلید "en":{"title":"...","excerpt":"...","bodyMarkdown":"..."} برای نسخهٔ انگلیسی' : ''}.
قواعد: چیزی را که در منابع نیست اختراع نکن؛ ادعای نیازمند بررسی را قطعی ننویس؛ مراحل و کد و لینک ابزار را نگه دار؛ در پایان بخش «منبع» با لینک منبع اصلی بیاور؛ لحن اول‌شخص و کاربردی، بدون اغراق تبلیغاتی.`;
  const user = `پیش‌نویس فعلی:\nعنوان: ${draft.title}\nدسته: ${draft.category || ''}\nتگ‌ها: ${(draft.tags || []).join('، ')}\n\n${sources}`;
  const res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model, temperature: 0.35,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  if (!res.ok) throw new Error(`بازنویسی AI ناموفق بود: LLM پاسخ خطا داد (HTTP ${res.status}).`);
  const data = await res.json();
  const raw = data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
  const jsonText = String(raw).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  let parsed;
  try { parsed = JSON.parse(jsonText); } catch { throw new Error('خروجی بازنویسی JSON معتبر نبود؛ دوباره تلاش کن.'); }
  const out = validateRewrite(parsed, includeEnglish);
  const usage = data.usage || {};
  const promptTokens = usage.prompt_tokens || 0;
  const completionTokens = usage.completion_tokens || 0;
  out.rewriteUsage = {
    promptTokens, completionTokens, model: cfg.model, at: new Date().toISOString(),
    estimatedCostUsd: Number(((promptTokens * cfg.inputPrice + completionTokens * cfg.outputPrice) / 1e6).toFixed(6)),
  };
  return out;
}

module.exports = {
  DEFAULTS, normalizeSitePublishSettings, resolveSitePublishConfig, publicSitePublishSettings,
  testSitePublishConnection, articleFromDraft, liveUrl, publishDraftToSite,
  unpublishDraftFromSite, draftPublishStatus, listSiteArticles, rewriteDraftWithLlm,
};
