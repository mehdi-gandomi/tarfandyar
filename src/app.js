'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Store, withReview } = require('./store');
const { extractLinks, extractHashtags } = require('./analyzer');
const { createAnalyzeAndSave } = require('./analyze-item');
const { createTelegramHandler, allowedUserIds: telegramAllowedIds, getMe: getTelegramMe } = require('./telegram');
const { publicLlmSettings, resolveLlmEnv, testLlmConnection, decryptApiKey } = require('./llm-profiles');
const { draftFromItems, draftToMarkdownFile } = require('./blog');
const { parseInstagramWebhook } = require('./webhooks');
const { allowedSenderIds, isSenderAllowed, replyEnabled, sendInstagramReply } = require('./instagram');
const { toolStatus, fetchMedia, transcribe } = require('./media');
const { transcribeConfig, transcribeFile } = require('./transcribe');
const {
  publicSitePublishSettings, resolveSitePublishConfig, testSitePublishConnection,
  publishDraftToSite, unpublishDraftFromSite, draftPublishStatus, listSiteArticles,
  rewriteDraftWithLlm,
} = require('./site-publish');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

function loadEnvFile(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* .env اختیاری است */ }
}

function llmSettingsSecret(env, dataFile) {
  if (env.LLM_SETTINGS_SECRET) return env.LLM_SETTINGS_SECRET;
  const secretFile = path.join(path.dirname(dataFile), '.llm-settings-secret');
  try {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing) return existing;
  } catch { /* ساخته می‌شود */ }
  const secret = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, secret, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return secret;
  } catch {
    try { return fs.readFileSync(secretFile, 'utf8').trim() || secret; } catch { return secret; }
  }
}

function createApp(opts = {}) {
  const env = opts.env || process.env;
  const dataFile = opts.dataFile || env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json');
  const store = new Store(dataFile, { seed: env.SEED_DEMO !== '0', llmSecret: llmSettingsSecret(env, dataFile) });
  const fetchFn = opts.fetchFn || fetch;
  const logger = opts.logger || console;
  // آخرین IGSID دیده‌شده، فقط برای اینکه مهدی شناسهٔ خودش را برای allowlist پیدا کند.
  // متن پیام و توکن هرگز لاگ نمی‌شوند؛ این مقدار فقط در /api/status (پشت ADMIN_TOKEN) دیده می‌شود.
  let lastInstagramSenderId = '';

  const analyzeAndSave = createAnalyzeAndSave(store, env, { fetchFn, downloadDir: path.join(path.dirname(dataFile), 'media'), getEnv: () => resolveLlmEnv(store, env) });
  const handleTelegramUpdate = createTelegramHandler({ store, env, fetchFn, analyzeAndSave, logger,
    mediaDir: path.join(path.dirname(dataFile), 'media') });

  let publishingDue = false;
  async function runDuePublishes(now = new Date()) {
    if (publishingDue) return { published: 0, skipped: true };
    publishingDue = true;
    let published = 0;
    try {
      for (const draft of store.listDrafts()) {
        if (draft.status !== 'scheduled' || !draft.scheduledAt) continue;
        if (Date.parse(draft.scheduledAt) > now.getTime()) continue;
        try {
          await publishDraftToSite({ store, env, fetchFn, draft, date: now });
          published++;
        } catch (e) {
          store.updateDraft(draft.id, { lastPublishError: String(e.message || e) });
          logger.log(`[site-publish] انتشار زمان‌بندی‌شده ناموفق بود: ${e.message || e}`);
        }
      }
    } finally { publishingDue = false; }
    return { published };
  }
  let publishTimer = null;
  if (String(env.SITE_PUBLISH_SCHEDULER || '') === '1') {
    publishTimer = setInterval(() => { runDuePublishes().catch(() => {}); }, 60 * 1000);
    if (publishTimer.unref) publishTimer.unref();
    runDuePublishes().catch(() => {});
  }

  function sendJson(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
  }
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let data = '';
      req.on('data', c => { data += c; if (data.length > 2e6) req.destroy(); });
      req.on('end', () => {
        if (!data) return resolve({});
        try { resolve(JSON.parse(data)); } catch { reject(new Error('JSON نامعتبر')); }
      });
      req.on('error', reject);
    });
  }
  function llmSettingsAllowed(req) {
    if (env.ADMIN_TOKEN) return authed(req);
    if (env.ALLOW_PANEL_LLM_SETTINGS === '1') return true;
    const remote = String(req.socket && req.socket.remoteAddress || '');
    return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote);
  }
  function authed(req) {
    if (!env.ADMIN_TOKEN) return true;
    const h = req.headers.authorization || '';
    return h === `Bearer ${env.ADMIN_TOKEN}` || req.headers['x-admin-token'] === env.ADMIN_TOKEN;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      // --- وبهوک‌ها (سکرت خودشان را دارند) ---
      if (p === '/webhooks/telegram' && req.method === 'POST') {
        if (env.TELEGRAM_WEBHOOK_SECRET &&
            req.headers['x-telegram-bot-api-secret-token'] !== env.TELEGRAM_WEBHOOK_SECRET)
          return sendJson(res, 401, { ok: false, error: 'secret نامعتبر' });
        const result = await handleTelegramUpdate(await readBody(req));
        return sendJson(res, 200, result);
      }
      if (p === '/webhooks/instagram' && req.method === 'GET') {
        const mode = url.searchParams.get('hub.mode');
        const token = url.searchParams.get('hub.verify_token');
        const challenge = url.searchParams.get('hub.challenge');
        if (mode === 'subscribe' && env.INSTAGRAM_VERIFY_TOKEN && token === env.INSTAGRAM_VERIFY_TOKEN) {
          res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(challenge || '');
        }
        return sendJson(res, 403, { ok: false, error: 'verify token نامعتبر یا تنظیم نشده' });
      }
      if (p === '/webhooks/instagram' && req.method === 'POST') {
        // پیام‌های is_echo در پارس حذف می‌شوند؛ اینجا فقط پیام ورودی واقعی می‌رسد:
        // شیر/فوروارد از اکانت شخصی مهدی به پیج جدای Professional خودش.
        const inputs = parseInstagramWebhook(await readBody(req));
        const results = [];
        const repliedFor = new Set();
        for (const input of inputs) {
          const senderId = input._senderId || '';
          delete input._senderId;
          if (senderId) {
            lastInstagramSenderId = senderId;
            // فقط شناسهٔ فرستنده لاگ می‌شود تا مهدی IGSID خودش را برای allowlist پیدا کند؛
            // متن پیام و توکن هرگز لاگ نمی‌شوند.
            logger.log(`[instagram] پیام ورودی از IGSID=${senderId}`);
          }
          if (!isSenderAllowed(env, senderId)) {
            results.push({ ignored: true, reason: 'sender_not_allowed' });
            continue;
          }
          const { item, duplicate } = store.createItem(input);
          const saved = duplicate ? item : await analyzeAndSave(item);
          // جواب تأییدی در همان دایرکت، best-effort: خطای ارسال وبهوک را خراب نمی‌کند.
          let reply = { sent: false, skipped: true, reason: 'already_replied' };
          const replyKey = senderId + ':' + item.id;
          if (!repliedFor.has(replyKey)) {
            repliedFor.add(replyKey);
            reply = await sendInstagramReply({ env, recipientId: senderId, item: saved, duplicate, fetchFn });
            if (!reply.sent && !reply.skipped)
              logger.log(`[instagram] ارسال جواب تأییدی ناموفق بود: ${reply.error}`);
          }
          results.push({ id: item.id, duplicate, reply });
        }
        return sendJson(res, 200, { ok: true, results });
      }

      // --- API ---
      if (p.startsWith('/api/')) {
        if (p === '/api/health') return sendJson(res, 200, { ok: true, app: 'tarfandyar' });
        if (!authed(req)) return sendJson(res, 401, { ok: false, error: 'توکن مدیر لازم است (ADMIN_TOKEN)' });

        if (p === '/api/status' && req.method === 'GET') {
          const llmSettings = publicLlmSettings(store, env);
          return sendJson(res, 200, {
            ok: true,
            llm: { ...llmSettings.effective, mode: llmSettings.effective.configured ? 'llm' : 'offline', profileCount: llmSettings.profiles.length },
            telegram: (() => {
              const tg = store.getTelegramSettings();
              return {
                configured: !!env.TELEGRAM_BOT_TOKEN,
                webhookSecret: !!env.TELEGRAM_WEBHOOK_SECRET,
                allowlistConfigured: telegramAllowedIds(env).length > 0,
                allowedUserCount: telegramAllowedIds(env).length,
                paired: !!tg.ownerId,
                ownerId: tg.ownerId,
                ownerName: tg.ownerName || '',
                pairedAt: tg.pairedAt,
                pairingPending: !!(tg.pairing && Date.parse(tg.pairing.expiresAt) > Date.now()),
                allowAll: String(env.TELEGRAM_ALLOW_ALL || '') === '1',
                panelUrl: !!env.PANEL_URL,
              };
            })(),
            instagram: {
              verifyToken: !!env.INSTAGRAM_VERIFY_TOKEN,
              accessToken: !!env.INSTAGRAM_ACCESS_TOKEN,
              replyEnabled: replyEnabled(env),
              allowlistConfigured: allowedSenderIds(env).length > 0,
              allowedSenderCount: allowedSenderIds(env).length,
              lastSenderId: lastInstagramSenderId || null,
            },
            transcribe: (() => { const c = transcribeConfig(env); return { provider: c.provider, configured: c.configured, model: c.provider === 'tinyasr' ? 'TinyASR ' + (c.language || 'fa') : (c.model || null), language: c.language || null }; })(),
            sitePublish: publicSitePublishSettings(store, env),
            adminProtected: !!env.ADMIN_TOKEN,
            tools: await toolStatus(env),
          });
        }
        if (p.startsWith('/api/llm/')) {
          if (!llmSettingsAllowed(req)) {
            return sendJson(res, 403, { ok: false, error: 'مدیریت LLM از پنل روی سرور عمومی فقط با ADMIN_TOKEN مجاز است.' });
          }
          const settingsPayload = () => ({ ok: true, ...publicLlmSettings(store, env) });
          if (p === '/api/llm/settings' && req.method === 'GET') return sendJson(res, 200, settingsPayload());
          if (p === '/api/llm/profiles' && req.method === 'POST') {
            try {
              const profile = store.saveLlmProfile(await readBody(req));
              return sendJson(res, 201, { ...settingsPayload(), profileId: profile.id });
            } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
          }
          if (p === '/api/llm/active' && req.method === 'POST') {
            const body = await readBody(req);
            if (!store.setActiveLlmProfile(body.profileId || null)) {
              return sendJson(res, 404, { ok: false, error: 'پروفایل LLM پیدا نشد' });
            }
            return sendJson(res, 200, settingsPayload());
          }
          if (p === '/api/llm/test' && req.method === 'POST') {
            const body = await readBody(req);
            let apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
            if (!apiKey && body.profileId) {
              const existing = store.getLlmSettings().profiles.find(x => x.id === body.profileId);
              if (existing) apiKey = decryptApiKey(existing.apiKeyCipher, store.llmSecret);
            }
            try {
              const result = await testLlmConnection({ baseUrl: body.baseUrl, model: body.model, apiKey }, fetchFn);
              return sendJson(res, 200, { ok: true, result });
            } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
          }
          const llmMatch = p.match(/^\/api\/llm\/profiles\/([^/]+)(\/(activate|test))?$/);
          if (llmMatch) {
            const profileId = decodeURIComponent(llmMatch[1]);
            const action = llmMatch[3];
            if (!action && req.method === 'PATCH') {
              try {
                const profile = store.saveLlmProfile(await readBody(req), profileId);
                if (!profile) return sendJson(res, 404, { ok: false, error: 'پروفایل LLM پیدا نشد' });
                return sendJson(res, 200, { ...settingsPayload(), profileId: profile.id });
              } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
            }
            if (!action && req.method === 'DELETE') {
              if (!store.deleteLlmProfile(profileId)) return sendJson(res, 404, { ok: false, error: 'پروفایل LLM پیدا نشد' });
              return sendJson(res, 200, settingsPayload());
            }
            if (action === 'activate' && req.method === 'POST') {
              if (!store.setActiveLlmProfile(profileId)) return sendJson(res, 404, { ok: false, error: 'پروفایل LLM پیدا نشد' });
              return sendJson(res, 200, settingsPayload());
            }
            if (action === 'test' && req.method === 'POST') {
              const profile = store.getLlmSettings().profiles.find(x => x.id === profileId);
              if (!profile) return sendJson(res, 404, { ok: false, error: 'پروفایل LLM پیدا نشد' });
              const result = await testLlmConnection({
                baseUrl: profile.baseUrl, model: profile.model,
                apiKey: decryptApiKey(profile.apiKeyCipher, store.llmSecret),
              }, fetchFn);
              store.recordLlmTest(profileId, result);
              return sendJson(res, 200, { ...settingsPayload(), result });
            }
          }
          return sendJson(res, 404, { ok: false, error: 'مسیر مدیریت LLM پیدا نشد' });
        }
        if (p.startsWith('/api/telegram/')) {
          if (!llmSettingsAllowed(req)) {
            return sendJson(res, 403, { ok: false, error: 'اتصال تلگرام از پنل روی سرور عمومی فقط با ADMIN_TOKEN مجاز است.' });
          }
          if (p === '/api/telegram/pairing' && req.method === 'POST') {
            if (!env.TELEGRAM_BOT_TOKEN) {
              return sendJson(res, 400, { ok: false, error: 'اول توکن بات را در .env بگذار و سرویس را بالا بیاور؛ بعد اتصال حساب از همین‌جا خودکار انجام می‌شود.' });
            }
            const pairing = store.createTelegramPairing();
            const me = await getTelegramMe(env, fetchFn);
            const username = me.ok && me.result && me.result.username ? me.result.username : '';
            return sendJson(res, 200, {
              ok: true,
              pairingUrl: username ? `https://t.me/${username}?start=${pairing.code}` : null,
              botUsername: username || null,
              pairCommand: `/pair ${pairing.code}`,
              expiresAt: pairing.expiresAt,
              note: username ? null : 'نام کاربری بات از تلگرام خوانده نشد؛ دستور اتصال را دستی برای بات بفرست.',
            });
          }
          if (p === '/api/telegram/owner' && req.method === 'DELETE') {
            store.clearTelegramOwner();
            return sendJson(res, 200, { ok: true, paired: false });
          }
          return sendJson(res, 404, { ok: false, error: 'مسیر اتصال تلگرام پیدا نشد' });
        }
        if (p.startsWith('/api/site-publish/')) {
          if (!llmSettingsAllowed(req)) {
            return sendJson(res, 403, { ok: false, error: 'تنظیمات انتشار روی سرور عمومی فقط با ADMIN_TOKEN مجاز است.' });
          }
          if (p === '/api/site-publish/settings' && req.method === 'GET') {
            return sendJson(res, 200, { ok: true, settings: publicSitePublishSettings(store, env) });
          }
          if (p === '/api/site-publish/settings' && req.method === 'PUT') {
            store.saveSitePublishSettings(await readBody(req));
            return sendJson(res, 200, { ok: true, settings: publicSitePublishSettings(store, env) });
          }
          if (p === '/api/site-publish/test' && req.method === 'POST') {
            const result = await testSitePublishConnection(resolveSitePublishConfig(store, env), fetchFn);
            store.recordSitePublishTest(result);
            return sendJson(res, 200, { ok: true, result, settings: publicSitePublishSettings(store, env) });
          }
          if (p === '/api/site-publish/articles' && req.method === 'GET') {
            try {
              return sendJson(res, 200, { ok: true, articles: await listSiteArticles({ store, env, fetchFn }) });
            } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
          }
          return sendJson(res, 404, { ok: false, error: 'مسیر انتشار سایت پیدا نشد' });
        }
        if (p === '/api/drafts/schedule-weekly' && req.method === 'POST') {
          const body = await readBody(req);
          const start = body.startAt ? new Date(body.startAt) : new Date();
          if (Number.isNaN(start.getTime())) return sendJson(res, 400, { ok: false, error: 'تاریخ شروع معتبر نیست' });
          const ids = Array.isArray(body.draftIds) ? body.draftIds : [];
          const scheduled = [];
          ids.forEach((id, i) => {
            const draft = store.getDraft(id);
            if (!draft || draft.status === 'published') return;
            const when = new Date(start.getTime() + i * 7 * 24 * 60 * 60 * 1000);
            scheduled.push(store.updateDraft(id, { status: 'scheduled', scheduledAt: when.toISOString(), lastPublishError: '' }));
          });
          return sendJson(res, 200, { ok: true, drafts: scheduled });
        }
        if (p === '/api/stats' && req.method === 'GET') return sendJson(res, 200, { ok: true, stats: store.stats() });
        if (p === '/api/reset' && req.method === 'POST') {
          const body = await readBody(req);
          store.reset(body.seed !== false);
          return sendJson(res, 200, { ok: true });
        }
        if (p === '/api/items' && req.method === 'GET') {
          const q = Object.fromEntries(url.searchParams);
          return sendJson(res, 200, { ok: true, items: store.listItems(q) });
        }
        if (p === '/api/items' && req.method === 'POST') {
          const body = await readBody(req);
          const text = [body.caption, body.transcript, body.rawText].filter(Boolean).join('\n');
          if (!body.sourceUrl && !text.trim()) return sendJson(res, 400, { ok: false, error: 'لینک یا متن لازم است' });
          const input = {
            sourceType: body.sourceType || (body.leadMagnet ? 'dm' : 'manual'),
            sourceUrl: body.sourceUrl || extractLinks(text).find(l => /instagram\.com\/(reel|p)\//.test(l)) || '',
            author: body.author || '', title: body.title || '',
            caption: body.caption || '', transcript: body.transcript || '', rawText: body.rawText || '',
            mediaType: body.mediaType || 'unknown',
            links: extractLinks(text), tags: extractHashtags(text),
            leadMagnet: body.leadMagnet || null,
          };
          const { item, duplicate } = store.createItem(input);
          const saved = duplicate ? item : await analyzeAndSave(item);
          return sendJson(res, duplicate ? 200 : 201, { ok: true, item: saved, duplicate });
        }
        const itemMatch = p.match(/^\/api\/items\/([^/]+)(\/([a-z-]+))?$/);
        if (itemMatch) {
          const item = store.getItem(itemMatch[1]);
          if (!item) return sendJson(res, 404, { ok: false, error: 'آیتم پیدا نشد' });
          const action = itemMatch[3];
          if (!action && req.method === 'GET') return sendJson(res, 200, { ok: true, item });
          if (!action && req.method === 'PATCH') {
            try {
              const body = await readBody(req);
              // ست دسته از پنل یعنی دستهٔ دستی و قفل؛ مگر صریحاً categoryManual:false بیاید.
              if ('category' in body && body.categoryManual === undefined) body.categoryManual = true;
              return sendJson(res, 200, { ok: true, item: withReview(store.updateItem(item.id, body)) });
            }
            catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
          }
          if (!action && req.method === 'DELETE') { store.deleteItem(item.id); return sendJson(res, 200, { ok: true }); }
          if (action === 'reanalyze' && req.method === 'POST') {
            const body = await readBody(req).catch(() => ({}));
            const saved = await analyzeAndSave(item, { overwriteManualCategory: !!body.overwriteManualCategory });
            return sendJson(res, 200, { ok: true, item: withReview(saved),
              message: saved.analysis && saved.analysis.mode === 'llm' ? 'تحلیل AI انجام شد.' : 'LLM تنظیم نیست؛ تحلیل آفلاین اجرا شد.' });
          }
          if (action === 'transcribe-force' && req.method === 'POST') {
            // رونویسی اجباری دستی: دروازهٔ کفایت متن را دور می‌زند.
            const tc = transcribeConfig(env);
            if (!tc.configured) {
              return sendJson(res, 501, { ok: false, status: 'needs_transcript_no_provider',
                message: 'ارائه‌دهندهٔ رونویسی تنظیم نیست؛ TRANSCRIBE_PROVIDER (tinyasr/vajlabs/nvidia/groq/local) را در .env بگذار، یا ترنسکریپت را دستی بچسبان.' });
            }
            const dir = path.join(path.dirname(dataFile), 'media');
            let file = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => f.startsWith(item.id + '.') && !f.endsWith('.txt')) : null;
            if (!file) {
              const dl = await fetchMedia(item, env, dir);
              if (!dl.ok || !dl.file) return sendJson(res, 501, { ok: false, status: dl.status, message: 'دانلود رسانه برای رونویسی اجباری ناموفق بود: ' + (dl.message || dl.status) });
              file = path.basename(dl.file);
            }
            const result = await transcribeFile(path.join(dir, file), env, fetchFn);
            if (!result.ok) {
              store.updateItem(item.id, { transcriptStatus: result.status, transcriptReason: result.message });
              return sendJson(res, 501, { ok: false, status: result.status, message: result.message });
            }
            const updated = store.updateItem(item.id, { transcript: result.transcript, mediaStatus: 'transcribed', transcriptStatus: 'transcribed', transcriptReason: 'رونویسی اجباری دستی از پنل. ' + (result.message || '') });
            const saved = await analyzeAndSave(updated);
            // analyzeAndSave وضعیت را already_have می‌کند؛ دلیل اجباری را برگردان
            const finalItem = store.updateItem(item.id, { transcriptStatus: 'transcribed', transcriptReason: 'رونویسی اجباری دستی از پنل. ' + (result.message || '') });
            return sendJson(res, 200, { ok: true, item: withReview(finalItem || saved), message: result.message });
          }
          if (action === 'transcribe-skip' && req.method === 'POST') {
            const updated = store.updateItem(item.id, { transcriptStatus: 'skipped_by_user', transcriptReason: 'رونویسی با تصمیم دستی کاربر رد شد.' });
            return sendJson(res, 200, { ok: true, item: withReview(updated), message: 'رونویسی رد شد و از صف بررسیِ رونویسی خارج شد.' });
          }
          if (action === 'lead-magnet' && req.method === 'POST') {
            const body = await readBody(req);
            const dmText = body.dmText || '';
            const links = extractLinks(dmText);
            const updated = store.updateItem(item.id, {
              leadMagnet: { keyword: body.keyword || '', dmText, links },
              links: [...new Set([...(item.links || []), ...links])],
            });
            return sendJson(res, 200, { ok: true, item: await analyzeAndSave(updated) });
          }
          if (action === 'fetch-media' && req.method === 'POST') {
            const dir = path.join(path.dirname(dataFile), 'media');
            const result = await fetchMedia(item, env, dir);
            store.updateItem(item.id, { mediaStatus: result.status });
            return sendJson(res, result.ok ? 200 : 501, { ok: result.ok, ...result });
          }
          if (action === 'transcribe' && req.method === 'POST') {
            const dir = path.join(path.dirname(dataFile), 'media');
            const file = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => f.startsWith(item.id + '.') && !f.endsWith('.txt')) : null;
            // اقدام دستی کاربر از دروازهٔ کفایت متن رد می‌شود؛ ارائه‌دهندهٔ env اگر تنظیم است، وگرنه Whisper محلی.
            const tc = transcribeConfig(env);
            const result = tc.provider !== 'none'
              ? await transcribeFile(file ? path.join(dir, file) : '', env, fetchFn)
              : await transcribe(file ? path.join(dir, file) : '', env);
            if (result.ok) {
              const updated = store.updateItem(item.id, { transcript: result.transcript, mediaStatus: 'transcribed', transcriptStatus: 'transcribed', transcriptReason: result.message || 'رونویسی دستی از پنل.' });
              return sendJson(res, 200, { ok: true, item: await analyzeAndSave(updated), message: result.message });
            }
            store.updateItem(item.id, { mediaStatus: result.status });
            return sendJson(res, 501, { ok: false, ...result });
          }
        }
        if (p === '/api/drafts' && req.method === 'GET') return sendJson(res, 200, { ok: true, drafts: store.listDrafts() });
        if (p === '/api/drafts' && req.method === 'POST') {
          const body = await readBody(req);
          const items = (body.itemIds || []).map(id => store.getItem(id)).filter(Boolean);
          if (!items.length) return sendJson(res, 400, { ok: false, error: 'آیتم معتبر انتخاب نشده' });
          const draft = store.createDraft(draftFromItems(items));
          items.forEach(i => store.updateItem(i.id, { publishStatus: 'draft' }));
          return sendJson(res, 201, { ok: true, draft });
        }
        const draftMatch = p.match(/^\/api\/drafts\/([^/]+)(\/(export\.md|publish|unpublish|publish-status|rewrite|schedule))?$/);
        if (draftMatch) {
          const draft = store.getDraft(draftMatch[1]);
          if (!draft) return sendJson(res, 404, { ok: false, error: 'پیش‌نویس پیدا نشد' });
          if (draftMatch[3] === 'export.md' && req.method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8',
              'Content-Disposition': `attachment; filename="${draft.slug}.md"` });
            return res.end(draftToMarkdownFile(draft));
          }
          if (draftMatch[3] === 'publish' && req.method === 'POST') {
            try {
              const body = await readBody(req);
              const current = Object.keys(body).length ? store.updateDraft(draft.id, body) : draft;
              const result = await publishDraftToSite({ store, env, fetchFn, draft: current });
              return sendJson(res, 200, { ok: true, ...result });
            } catch (e) {
              store.updateDraft(draft.id, { lastPublishError: String(e.message || e) });
              return sendJson(res, 400, { ok: false, error: e.message });
            }
          }
          if (draftMatch[3] === 'unpublish' && req.method === 'POST') {
            try {
              const result = await unpublishDraftFromSite({ store, env, fetchFn, draft });
              return sendJson(res, 200, { ok: true, ...result });
            } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
          }
          if (draftMatch[3] === 'publish-status' && req.method === 'GET') {
            try {
              return sendJson(res, 200, { ok: true, status: await draftPublishStatus({ store, env, fetchFn, draft }) });
            } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
          }
          if (draftMatch[3] === 'rewrite' && req.method === 'POST') {
            try {
              const body = await readBody(req);
              const current = body.draft ? store.updateDraft(draft.id, body.draft) : draft;
              const items = (current.itemIds || []).map(id => store.getItem(id)).filter(Boolean);
              const rewritten = await rewriteDraftWithLlm({
                draft: current, items, env: resolveLlmEnv(store, env), fetchFn,
                includeEnglish: !!body.includeEnglish,
              });
              const updated = store.updateDraft(draft.id, rewritten);
              return sendJson(res, 200, { ok: true, draft: updated });
            } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
          }
          if (draftMatch[3] === 'schedule' && req.method === 'POST') {
            const body = await readBody(req);
            if (!body.scheduledAt) {
              const updated = store.updateDraft(draft.id, { status: 'draft', scheduledAt: null });
              return sendJson(res, 200, { ok: true, draft: updated });
            }
            const when = new Date(body.scheduledAt);
            if (Number.isNaN(when.getTime())) return sendJson(res, 400, { ok: false, error: 'تاریخ انتشار معتبر نیست' });
            const current = body.draft ? store.updateDraft(draft.id, body.draft) : draft;
            const updated = store.updateDraft(current.id, {
              status: 'scheduled', scheduledAt: when.toISOString(), lastPublishError: '',
            });
            return sendJson(res, 200, { ok: true, draft: updated });
          }
          if (req.method === 'PATCH') {
            const body = await readBody(req);
            const updated = store.updateDraft(draft.id, body);
            if (body.status === 'published')
              (updated.itemIds || []).forEach(id => store.getItem(id) && store.updateItem(id, { publishStatus: 'published' }));
            return sendJson(res, 200, { ok: true, draft: updated });
          }
          if (req.method === 'DELETE') { store.deleteDraft(draft.id); return sendJson(res, 200, { ok: true }); }
        }
        return sendJson(res, 404, { ok: false, error: 'مسیر پیدا نشد' });
      }

      // --- فایل‌های استاتیک ---
      const filePath = path.join(PUBLIC_DIR, p === '/' ? 'index.html' : p.replace(/^\//, ''));
      if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('پیدا نشد');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      return res.end(fs.readFileSync(filePath));
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: String(e.message || e) });
    }
  });

  return { server, store, handleTelegramUpdate, analyzeAndSave, runDuePublishes };
}

module.exports = { createApp, loadEnvFile };
