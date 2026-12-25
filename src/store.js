'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { seedItems } = require('./seed');

function id(prefix) { return prefix + '_' + crypto.randomBytes(6).toString('hex'); }
function now() { return new Date().toISOString(); }

/** نرمال‌سازی URL برای حذف تکراری: حذف کوئری‌های ردیابی، اسلش انتهایی و www */
function normalizeUrl(raw) {
  if (!raw) return '';
  try {
    const u = new URL(String(raw).trim());
    u.hostname = u.hostname.replace(/^www\./, '').toLowerCase();
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|igsh|igshid|fbclid|gclid|si$|feature$)/i.test(k)) u.searchParams.delete(k);
    }
    let p = u.pathname.replace(/\/+$/, '');
    // یکسان‌سازی /reel/ و /reels/ اینستاگرام
    p = p.replace(/^\/(reels)\//, '/reel/');
    const q = u.searchParams.toString();
    return `${u.protocol}//${u.hostname}${p}${q ? '?' + q : ''}`;
  } catch { return String(raw).trim().toLowerCase(); }
}

function dedupeKey(item) {
  if (item.externalId) return 'ext:' + item.externalId;
  if (item.sourceUrl) return 'url:' + normalizeUrl(item.sourceUrl);
  const text = (item.rawText || item.caption || item.title || '').trim().replace(/\s+/g, ' ').slice(0, 300);
  return 'txt:' + crypto.createHash('sha1').update(text).digest('hex');
}

const STATUSES = ['inbox', 'read', 'done', 'archived'];
const PUBLISH_STATUSES = ['private', 'candidate', 'draft', 'published'];

const REVIEW_TRANSCRIPT_STATUSES = ['needs_transcript_no_provider','needs_transcript_no_media','needs_transcript_download_failed','transcribe_failed','empty','no_file'];
/** صف بررسی: اطمینان پایین یا رونویسی رد/ناموفق؛ با ست دستی دسته از صف خارج می‌شود. */
function needsReview(item) {
  if (!item || item.categoryManual) return false;
  const conf = item.analysis && typeof item.analysis.confidence === 'number' ? item.analysis.confidence : null;
  if (conf !== null && conf < 0.6) return true;
  return REVIEW_TRANSCRIPT_STATUSES.includes(item.transcriptStatus || '');
}
function withReview(item) { return item ? { ...item, needsReview: needsReview(item) } : item; }

class Store {
  constructor(file, opts = {}) {
    this.file = file;
    this.data = { items: [], drafts: [] };
    this.load(opts.seed !== false);
  }
  load(seed) {
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (parsed && Array.isArray(parsed.items)) { this.data = parsed; return; }
      }
    } catch { /* فایل خراب: از صفر شروع می‌کنیم ولی روی آن نمی‌نویسیم تا save بعدی */ }
    if (seed) this.data.items = seedItems();
    this.save();
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file); // نوشتن اتمیک
  }
  reset(seed = true) { this.data = { items: seed ? seedItems() : [], drafts: [] }; this.save(); }

  createItem(input) {
    const item = {
      id: id('itm'),
      sourceType: input.sourceType || 'manual',
      sourceUrl: input.sourceUrl || '',
      externalId: input.externalId || '',
      author: input.author || '',
      title: input.title || '',
      caption: input.caption || '',
      transcript: input.transcript || '',
      transcriptStatus: input.transcriptStatus || 'not_requested',
      transcriptReason: input.transcriptReason || '',
      note: input.note || '',
      commentText: input.commentText || '',
      rawText: input.rawText || '',
      mediaType: input.mediaType || 'unknown',
      status: 'inbox',
      publishStatus: 'private',
      favorite: false,
      category: input.category || '',
      categoryManual: !!input.categoryManual,
      tags: input.tags || [],
      links: input.links || [],
      leadMagnet: input.leadMagnet || null,
      analysis: null,
      mediaStatus: input.mediaStatus || 'not_requested',
      demo: !!input.demo,
      createdAt: now(), updatedAt: now(),
    };
    item.dedupeKey = dedupeKey(item);
    const existing = this.data.items.find(i => i.dedupeKey === item.dedupeKey);
    if (existing) return { item: existing, duplicate: true };
    this.data.items.unshift(item);
    this.save();
    return { item, duplicate: false };
  }
  getItem(itemId) { return this.data.items.find(i => i.id === itemId) || null; }
  updateItem(itemId, patch) {
    const item = this.getItem(itemId);
    if (!item) return null;
    const allowed = ['title','caption','transcript','transcriptStatus','transcriptReason','note','commentText','rawText','author','sourceUrl','mediaType','status','publishStatus','favorite','category','tags','links','leadMagnet','analysis','mediaStatus','categoryManual'];
    for (const k of allowed) if (k in patch) item[k] = patch[k];
    if (patch.status && !STATUSES.includes(patch.status)) throw new Error('وضعیت نامعتبر است');
    if (patch.publishStatus && !PUBLISH_STATUSES.includes(patch.publishStatus)) throw new Error('وضعیت انتشار نامعتبر است');
    item.updatedAt = now();
    this.save();
    return item;
  }
  deleteItem(itemId) {
    const before = this.data.items.length;
    this.data.items = this.data.items.filter(i => i.id !== itemId);
    if (this.data.items.length !== before) { this.save(); return true; }
    return false;
  }
  listItems({ q = '', category = '', status = '', publishStatus = '', favorite = '', sourceType = '', sort = 'newest', review = '' } = {}) {
    const needle = q.trim().toLowerCase();
    let out = this.data.items.filter(i => {
      if (category && i.category !== category) return false;
      if (status && i.status !== status) return false;
      if (publishStatus && i.publishStatus !== publishStatus) return false;
      if (sourceType && i.sourceType !== sourceType) return false;
      if (favorite === '1' && !i.favorite) return false;
      if (review === '1' && !needsReview(i)) return false;
      if (needle) {
        const hay = [i.title, i.caption, i.transcript, i.rawText, i.author, i.category,
          (i.tags || []).join(' '),
          i.analysis ? [i.analysis.title, i.analysis.summary, i.analysis.practicalTip, (i.analysis.tools || []).join(' ')].join(' ') : ''
        ].join(' ').toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    if (sort === 'oldest') out = [...out].reverse();
    if (sort === 'title') out = [...out].sort((a, b) => (a.title || '').localeCompare(b.title || '', 'fa'));
    return out.map(withReview);
  }
  stats() {
    const items = this.data.items;
    const byCategory = {}, byStatus = {}, byPublish = {}, bySource = {};
    for (const i of items) {
      byCategory[i.category || 'دسته‌بندی‌نشده'] = (byCategory[i.category || 'دسته‌بندی‌نشده'] || 0) + 1;
      byStatus[i.status] = (byStatus[i.status] || 0) + 1;
      byPublish[i.publishStatus] = (byPublish[i.publishStatus] || 0) + 1;
      bySource[i.sourceType] = (bySource[i.sourceType] || 0) + 1;
    }
    const usage = items.reduce((acc, i) => {
      if (i.analysis && i.analysis.usage) {
        acc.promptTokens += i.analysis.usage.promptTokens || 0;
        acc.completionTokens += i.analysis.usage.completionTokens || 0;
        acc.estimatedCostUsd += i.analysis.usage.estimatedCostUsd || 0;
        acc.llmCalls += i.analysis.mode === 'llm' ? 1 : 0;
      }
      return acc;
    }, { promptTokens: 0, completionTokens: 0, estimatedCostUsd: 0, llmCalls: 0 });
    return {
      total: items.length,
      inbox: byStatus.inbox || 0,
      done: byStatus.done || 0,
      favorites: items.filter(i => i.favorite).length,
      candidates: byPublish.candidate || 0,
      needsReview: items.filter(needsReview).length,
      drafts: this.data.drafts.length,
      published: byPublish.published || 0,
      byCategory, byStatus, byPublish, bySource, usage,
    };
  }
  createDraft(draft) {
    const d = { id: id('drf'), status: 'draft', createdAt: now(), updatedAt: now(), ...draft };
    this.data.drafts.unshift(d); this.save(); return d;
  }
  getDraft(draftId) { return this.data.drafts.find(d => d.id === draftId) || null; }
  updateDraft(draftId, patch) {
    const d = this.getDraft(draftId); if (!d) return null;
    for (const k of ['title','slug','excerpt','metaDescription','category','tags','bodyMarkdown','status','sources','itemIds'])
      if (k in patch) d[k] = patch[k];
    d.updatedAt = now(); this.save(); return d;
  }
  deleteDraft(draftId) {
    const before = this.data.drafts.length;
    this.data.drafts = this.data.drafts.filter(d => d.id !== draftId);
    if (this.data.drafts.length !== before) { this.save(); return true; }
    return false;
  }
}

module.exports = { Store, normalizeUrl, dedupeKey, needsReview, withReview, STATUSES, PUBLISH_STATUSES };
