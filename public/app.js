'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fa = n => Number(n || 0).toLocaleString('fa-IR');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

let items = [], drafts = [], stats = null, statusInfo = null, llmSettings = null;
let selected = new Set(), activeDraftId = null;

const CATEGORY_META = {
  'برنامه‌نویسی': ['grad-purple', 'M8 6l-6 6 6 6M16 6l6 6-6 6'],
  'هوش مصنوعی': ['grad-teal', 'M12 3v3M12 18v3M3 12h3M18 12h3M7 7l2 2M15 15l2 2M17 7l-2 2M9 15l-2 2'],
  'ابزار و نرم‌افزار': ['grad-blue', 'M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 0 0 6-6L14 13l-3-3 3.7-3.7z'],
  'طراحی و UI': ['grad-pink', 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-.5-1.5.5-2.5S21 15 21 11a9 9 0 0 0-9-8z'],
  'کسب‌وکار و فروش': ['grad-amber', 'M3 17l6-6 4 4 8-8M15 7h6v6'],
  'آموزش و یادگیری': ['grad-green', 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5'],
  'ایده و یادداشت': ['grad-red', 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z'],
  'عمومی': ['grad-slate', 'M4 4h16v16H4zM4 9h16M9 9v11'],
};
const SOURCE_LABEL = { instagram: 'اینستاگرام', telegram: 'تلگرام', dm: 'دایرکت', manual: 'دستی' };
const STATUS_LABEL = { inbox: 'خوانده‌نشده', read: 'خوانده‌شده', done: 'انجام‌شده', archived: 'آرشیو' };
const PUB_LABEL = { private: 'خصوصی', candidate: 'کاندید انتشار', draft: 'پیش‌نویس بلاگ', published: 'منتشرشده' };

function token() { return localStorage.getItem('tarfandyar_admin_token') || ''; }
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token() ? { Authorization: 'Bearer ' + token() } : {}), ...(opts.headers || {}) },
  });
  if (res.status === 401) {
    const t = prompt('این پنل با ADMIN_TOKEN محافظت شده است. توکن را وارد کن:');
    if (t) { localStorage.setItem('tarfandyar_admin_token', t); return api(path, opts); }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || ('خطای ' + res.status));
  return data;
}
function toast(msg, err = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : ''); el.textContent = msg;
  $('#toastWrap').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .4s'; setTimeout(() => el.remove(), 420); }, 3400);
}
function goto(view) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.nav-btn[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function cardHtml(item, i, selectable) {
  const a = item.analysis || {};
  return `<article class="card" data-id="${item.id}" style="animation-delay:${Math.min(i * 60, 420)}ms" tabindex="0">
    ${selectable ? `<input type="checkbox" class="select-box" data-select="${item.id}" ${selected.has(item.id) ? 'checked' : ''} aria-label="انتخاب برای مقالهٔ جامع">` : ''}
    <div class="card-top">
      <span class="chip cat">${esc(item.category || 'دسته‌بندی‌نشده')}</span>
      <span class="chip">${esc(SOURCE_LABEL[item.sourceType] || item.sourceType)}</span>
      <span class="chip">${esc(STATUS_LABEL[item.status] || item.status)}</span>
      ${item.publishStatus !== 'private' ? `<span class="chip pub-${item.publishStatus}">${esc(PUB_LABEL[item.publishStatus])}</span>` : ''}
      ${item.categoryManual ? '<span class="chip">✋ دستهٔ دستی</span>' : ''}
      ${item.needsReview ? '<span class="chip pub-candidate">⚠ نیاز به بررسی</span>' : ''}
      ${item.demo ? '<span class="demo-flag">دمو</span>' : ''}
    </div>
    <h3>${esc(a.title || item.title || 'بدون عنوان')}</h3>
    <p class="summary">${esc(a.summary || item.caption || item.rawText || '')}</p>
    ${a.practicalTip ? `<div class="tip"><b>نکتهٔ عملی:</b> ${esc(a.practicalTip)}</div>` : ''}
    ${(item.tags || []).length ? `<div class="tags">${item.tags.map(t => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="card-foot">
      <button class="mini-btn ${item.favorite ? 'on' : ''}" data-act="fav" data-id="${item.id}">${item.favorite ? '★ علاقه‌مندی' : '☆ علاقه‌مندی'}</button>
      <button class="mini-btn" data-act="done" data-id="${item.id}">${item.status === 'done' ? 'برگردان به صندوق' : 'انجام شد'}</button>
      ${item.sourceUrl ? `<a class="mini-btn" href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer" data-source-link>▶ مشاهدهٔ ویدیو/منبع اصلی</a>` : '<span class="chip">لینک منبع ثبت نشده</span>'}
      <button class="mini-btn" data-act="ai" data-id="${item.id}">🤖 تحلیل AI</button>
      <span class="spacer"></span>
      <span class="chip">${a.mode === 'llm' ? 'تحلیل LLM' : 'تحلیل آفلاین'}</span>
    </div>
  </article>`;
}
function bindCards(container) {
  container.querySelectorAll('.card').forEach(card => {
    card.addEventListener('mousemove', e => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--mx', (x * 100) + '%'); card.style.setProperty('--my', (y * 100) + '%');
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        card.style.transform = `perspective(900px) rotateY(${(x - .5) * -5}deg) rotateX(${(y - .5) * 5}deg) translateY(-4px)`;
    });
    card.addEventListener('mouseleave', () => { card.style.transform = ''; });
    card.addEventListener('click', e => {
      if (e.target.closest('button,input,a')) return;
      openDrawer(card.dataset.id);
    });
  });
  container.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', async e => {
    e.stopPropagation();
    const item = items.find(i => i.id === btn.dataset.id);
    try {
      if (btn.dataset.act === 'fav') await api('/api/items/' + item.id, { method: 'PATCH', body: JSON.stringify({ favorite: !item.favorite }) });
      if (btn.dataset.act === 'done') await api('/api/items/' + item.id, { method: 'PATCH', body: JSON.stringify({ status: item.status === 'done' ? 'inbox' : 'done' }) });
      if (btn.dataset.act === 'ai') {
        btn.disabled = true; btn.textContent = 'در حال تحلیل…';
        const r = await api(`/api/items/${item.id}/reanalyze`, { method: 'POST', body: '{}' });
        toast(r.message || 'تحلیل انجام شد');
      }
      await refresh();
    } catch (err) { toast(err.message, true); }
  }));
  container.querySelectorAll('[data-select]').forEach(cb => cb.addEventListener('change', () => {
    cb.checked ? selected.add(cb.dataset.select) : selected.delete(cb.dataset.select);
    cb.closest('.card').classList.toggle('selected', cb.checked);
    updateCombine();
  }));
}
function updateCombine() {
  $('#selCount').textContent = fa(selected.size);
  $('#combineBtn').disabled = selected.size < 2;
}

function renderDashboard() {
  if (!stats) return;
  const cards = [
    [stats.total, 'کل ترفندها'], [stats.inbox, 'خوانده‌نشده'], [stats.done, 'انجام‌شده'],
    [stats.favorites, 'علاقه‌مندی'], [stats.candidates, 'کاندید انتشار'], [stats.needsReview || 0, '⚠ نیاز به بررسی'], [stats.drafts, 'پیش‌نویس بلاگ'],
  ];
  $('#statsGrid').innerHTML = cards.map(([n, l], i) =>
    `<div class="stat" style="animation-delay:${i * 70}ms"><div class="num">${fa(n)}</div><div class="lbl">${l}</div></div>`).join('');
  $('#inboxBadge').textContent = fa(stats.inbox);
  const cats = Object.entries(stats.byCategory).sort((a, b) => b[1] - a[1]);
  $('#catGrid').innerHTML = cats.map(([name, count], i) => {
    const [grad, path] = CATEGORY_META[name] || CATEGORY_META['عمومی'];
    return `<div class="cat-tile" data-cat="${esc(name)}" style="animation-delay:${i * 60}ms" tabindex="0">
      <div class="tile-icon ${grad}"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></div>
      <b>${esc(name)}</b><small>${fa(count)} آیتم</small></div>`;
  }).join('') || '<p class="hint">هنوز دسته‌ای نیست؛ اولین ترفند را اضافه کن.</p>';
  $$('#catGrid .cat-tile').forEach(t => t.addEventListener('click', () => {
    $('#fCategory').value = t.dataset.cat; goto('inbox'); renderInbox();
  }));
  const recent = items.slice(0, 3);
  $('#recentCards').innerHTML = recent.map((it, i) => cardHtml(it, i, false)).join('');
  bindCards($('#recentCards'));
  const sel = $('#fCategory'), cur = sel.value;
  sel.innerHTML = '<option value="">همهٔ دسته‌ها</option>' + cats.map(([n]) => `<option>${esc(n)}</option>`).join('');
  sel.value = cur;
}

async function renderInbox() {
  const q = new URLSearchParams({
    q: $('#fSearch').value, category: $('#fCategory').value, status: $('#fStatus').value,
    publishStatus: $('#fPublish').value, sourceType: $('#fSource').value,
    favorite: $('#fFav').checked ? '1' : '', review: $('#fReview').checked ? '1' : '', sort: $('#fSort').value,
  });
  $('#inboxCards').innerHTML = '<div class="skeleton"></div>'.repeat(3);
  const data = await api('/api/items?' + q);
  $('#inboxCards').innerHTML = data.items.map((it, i) => cardHtml(it, i, true)).join('');
  $('#inboxEmpty').hidden = data.items.length > 0;
  bindCards($('#inboxCards'));
  updateCombine();
}

function openDrawer(id) {
  const item = items.find(i => i.id === id);
  if (!item) return;
  const a = item.analysis || {};
  const d = $('#drawer');
  d.innerHTML = `
    <div class="modal-head"><span class="chip cat">${esc(item.category || '')}</span>
      <button class="icon-btn" id="drawerClose" aria-label="بستن">✕</button></div>
    <h3>${esc(a.title || item.title || 'بدون عنوان')}</h3>
    <div class="row">
      <span class="chip">${esc(SOURCE_LABEL[item.sourceType] || '')}</span>
      <span class="chip">${esc(STATUS_LABEL[item.status] || '')}</span>
      <span class="chip pub-${item.publishStatus}">${esc(PUB_LABEL[item.publishStatus])}</span>
      <span class="chip">${a.mode === 'llm' ? 'تحلیل LLM: ' + esc(a.model || '') : 'تحلیل آفلاین'}</span>
      ${item.categoryManual ? '<span class="chip">✋ دستهٔ دستی (قفل)</span>' : ''}
      ${item.needsReview ? '<span class="chip pub-candidate">⚠ نیاز به بررسی</span>' : ''}
      ${item.demo ? '<span class="demo-flag">دادهٔ دمو</span>' : ''}
    </div>
    ${a.summary ? `<div class="block"><h4>خلاصه</h4><p>${esc(a.summary)}</p></div>` : ''}
    ${a.practicalTip ? `<div class="block"><h4>نکتهٔ عملی</h4><p>${esc(a.practicalTip)}</p></div>` : ''}
    ${a.steps && a.steps.length ? `<div class="block"><h4>مراحل</h4><ol>${a.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol></div>` : ''}
    ${a.tools && a.tools.length ? `<div class="block"><h4>ابزارها و پکیج‌ها</h4><div class="tags">${a.tools.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div></div>` : ''}
    ${(item.links || []).length ? `<div class="block"><h4>لینک‌ها</h4>${item.links.map(l => `<div><a href="${esc(l)}" target="_blank" rel="noopener" dir="ltr">${esc(l)}</a></div>`).join('')}</div>` : ''}
    ${a.nextAction ? `<div class="block"><h4>اقدام بعدی</h4><p>${esc(a.nextAction)}</p></div>` : ''}
    <div class="block"><h4>اعتماد تحلیل: ${fa(Math.round((a.confidence || 0) * 100))}٪</h4>
      <div class="conf-bar"><i style="width:${Math.round((a.confidence || 0) * 100)}%"></i></div>
      ${a.llmError ? `<p class="hint">LLM خطا داد و تحلیل آفلاین جایگزین شد: ${esc(a.llmError)}</p>` : ''}
      ${a.usage && a.mode === 'llm' ? `<p class="hint">مصرف: ${fa(a.usage.promptTokens)} توکن ورودی، ${fa(a.usage.completionTokens)} خروجی، برآورد هزینه $${a.usage.estimatedCostUsd}</p>` : ''}
    </div>
    <div class="block"><h4>منبع اصلی</h4>
      ${item.sourceUrl
        ? `<a class="btn primary" href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">▶ مشاهدهٔ ویدیو/منبع اصلی</a>
           <div class="hint" dir="ltr">${esc(item.sourceUrl)}</div>`
        : '<p class="hint">لینک منبع ثبت نشده است.</p>'}
      ${item.author ? `<div class="hint">نویسنده: @${esc(item.author.replace(/^@/, ''))}</div>` : ''}
    </div>
    <div class="block"><h4>✋ ویرایش دستی</h4>
      <label>عنوان<input id="mTitle" value="${esc(item.title || a.title || '')}"></label>
      <div class="grid2">
        <label>دسته‌بندی<select id="mCategory">
          ${[...new Set([...Object.keys(CATEGORY_META), item.category].filter(Boolean))].map(c => `<option ${c === item.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select></label>
        <label>یا دستهٔ سفارشی<input id="mCategoryCustom" placeholder="خالی = انتخاب بالا"></label>
      </div>
      <label>تگ‌ها (با ویرگول)<input id="mTags" value="${esc((item.tags || []).join('، '))}"></label>
      <label>وضعیت<select id="mStatus">
        ${Object.entries(STATUS_LABEL).map(([v, l]) => `<option value="${v}" ${v === item.status ? 'selected' : ''}>${l}</option>`).join('')}
      </select></label>
      <button class="btn primary" id="mSave">ذخیرهٔ دستی (دسته قفل می‌شود)</button>
      <p class="hint">دستهٔ دستی با تحلیل خودکار/مجدد بازنویسی نمی‌شود؛ فقط با تیک «بازنویسی دستهٔ دستی» زیر دکمهٔ تحلیل AI عوض می‌شود. با ست دستی، آیتم از صف بررسی خارج می‌شود.</p>
    </div>
    ${item.leadMagnet ? `<div class="block"><h4>دایرکت lead-magnet ${item.leadMagnet.keyword ? '(کلمه: ' + esc(item.leadMagnet.keyword) + ')' : ''}</h4><div class="raw">${esc(item.leadMagnet.dmText || '')}</div></div>` : ''}
    ${(item.caption || item.transcript || item.rawText) ? `<div class="block"><h4>متن خام</h4><div class="raw">${esc([item.caption, item.transcript, item.rawText].filter(Boolean).join('\n\n'))}</div></div>` : ''}
    <div class="block"><h4>وضعیت مدیا: ${esc(item.mediaStatus || 'not_requested')}</h4>
      <p class="hint">دانلود از اینستا شکننده است؛ اگر ناموفق بود، فایل/ترنسکریپت را دستی اضافه کن.</p></div>
    ${item.transcriptStatus && item.transcriptStatus !== 'not_requested' ? `<div class="block"><h4>🎙 رونویسی: ${esc(item.transcriptStatus)}</h4>
      ${item.transcriptReason ? `<p class="hint">${esc(item.transcriptReason)}</p>` : ''}</div>` : ''}
    <div class="drawer-actions">
      <button class="btn primary" id="dBlog">تبدیل به مقالهٔ بلاگ</button>
      <button class="btn" id="dCandidate">${item.publishStatus === 'candidate' ? 'حذف از کاندیدها' : 'کاندید انتشار کن'}</button>
      <button class="btn" id="dReanalyze">🤖 تحلیل AI</button>
      <label class="check"><input type="checkbox" id="dOverwriteManual"> بازنویسی دستهٔ دستی</label>
      <button class="btn" id="dForceTranscribe">🎙 رونویسی اجباری</button>
      <button class="btn" id="dSkipTranscribe">رد رونویسی</button>
      <button class="btn" id="dFetch">تلاش دانلود مدیا</button>
      <button class="btn" id="dArchive">${item.status === 'archived' ? 'خروج از آرشیو' : 'آرشیو'}</button>
      <button class="btn danger" id="dDelete">حذف</button>
    </div>`;
  $('#drawerBackdrop').hidden = false; d.hidden = false;
  const close = () => { d.hidden = true; $('#drawerBackdrop').hidden = true; };
  $('#drawerClose').onclick = close;
  $('#drawerBackdrop').onclick = close;
  const act = async fn => { try { await fn(); close(); await refresh(); } catch (e) { toast(e.message, true); } };
  $('#dBlog').onclick = () => act(async () => {
    const r = await api('/api/drafts', { method: 'POST', body: JSON.stringify({ itemIds: [item.id] }) });
    activeDraftId = r.draft.id; toast('پیش‌نویس بلاگ ساخته شد'); goto('blog');
  });
  $('#dCandidate').onclick = () => act(async () => {
    await api('/api/items/' + item.id, { method: 'PATCH', body: JSON.stringify({ publishStatus: item.publishStatus === 'candidate' ? 'private' : 'candidate' }) });
    toast('وضعیت انتشار به‌روز شد');
  });
  $('#mSave').onclick = () => act(async () => {
    const category = $('#mCategoryCustom').value.trim() || $('#mCategory').value;
    await api('/api/items/' + item.id, { method: 'PATCH', body: JSON.stringify({
      title: $('#mTitle').value.trim(), category, categoryManual: true,
      tags: $('#mTags').value.split(/[،,]/).map(x => x.trim()).filter(Boolean),
      status: $('#mStatus').value,
    }) });
    toast('دستی ذخیره شد؛ دسته قفل و از صف بررسی خارج شد');
  });
  $('#dReanalyze').onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'در حال تحلیل…';
    try {
      const r = await api(`/api/items/${item.id}/reanalyze`, { method: 'POST', body: JSON.stringify({ overwriteManualCategory: $('#dOverwriteManual').checked }) });
      toast(r.message || 'تحلیل انجام شد'); close(); await refresh();
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = '🤖 تحلیل AI'; }
  };
  $('#dForceTranscribe').onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'در حال رونویسی…';
    try {
      const r = await api(`/api/items/${item.id}/transcribe-force`, { method: 'POST', body: '{}' });
      toast(r.message || 'رونویسی انجام شد'); close(); await refresh();
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = '🎙 رونویسی اجباری'; }
  };
  $('#dSkipTranscribe').onclick = () => act(async () => {
    const r = await api(`/api/items/${item.id}/transcribe-skip`, { method: 'POST', body: '{}' });
    toast(r.message || 'رونویسی رد شد');
  });
  $('#dArchive').onclick = () => act(async () => {
    await api('/api/items/' + item.id, { method: 'PATCH', body: JSON.stringify({ status: item.status === 'archived' ? 'inbox' : 'archived' }) });
  });
  $('#dDelete').onclick = () => { if (confirm('این آیتم حذف شود؟')) act(async () => { await api('/api/items/' + item.id, { method: 'DELETE' }); toast('حذف شد'); }); };
  $('#dFetch').onclick = async () => {
    toast('در حال تلاش برای دانلود…');
    try { const r = await api(`/api/items/${item.id}/fetch-media`, { method: 'POST', body: '{}' }); toast(r.message || 'انجام شد'); }
    catch (e) { toast(e.message, true); }
    await refresh();
  };
  if (item.status === 'inbox') api('/api/items/' + item.id, { method: 'PATCH', body: JSON.stringify({ status: 'read' }) }).then(() => refresh(false));
}

function mdPreview(md) {
  const lines = String(md || '').split(/\r?\n/);
  let html = '', inList = false;
  const inline = s => esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  for (const line of lines) {
    if (/^\s*[-*]\s+/.test(line)) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${inline(line.replace(/^\s*[-*]\s+/, ''))}</li>`;
      continue;
    }
    if (inList) { html += '</ul>'; inList = false; }
    if (/^###\s+/.test(line)) html += `<h4>${inline(line.replace(/^###\s+/, ''))}</h4>`;
    else if (/^##\s+/.test(line)) html += `<h3>${inline(line.replace(/^##\s+/, ''))}</h3>`;
    else if (/^#\s+/.test(line)) html += `<h2>${inline(line.replace(/^#\s+/, ''))}</h2>`;
    else if (/^>\s?/.test(line)) html += `<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`;
    else if (line.trim()) html += `<p>${inline(line)}</p>`;
  }
  if (inList) html += '</ul>';
  return html;
}
function draftStatusLabel(d) {
  if (d.status === 'published') return 'منتشرشده روی سایت';
  if (d.status === 'scheduled') return 'زمان‌بندی‌شده' + (d.scheduledAt ? ' · ' + new Date(d.scheduledAt).toLocaleString('fa-IR') : '');
  return 'پیش‌نویس';
}
function renderDrafts() {
  const list = $('#draftList');
  const unpublished = drafts.filter(d => d.status !== 'published');
  list.innerHTML = (unpublished.length > 1
    ? `<div class="draft-tools"><button class="mini-btn" id="scheduleWeekly" type="button">زمان‌بندی هفتگی ${fa(unpublished.length)} پیش‌نویس از فردا</button></div>`
    : '') + (drafts.length ? drafts.map(d => `
    <div class="draft-item ${d.id === activeDraftId ? 'active' : ''}" data-draft="${d.id}">
      <b>${esc(d.title)}</b>
      <small>${esc(d.category || '')} · ${esc(draftStatusLabel(d))} · ${fa((d.itemIds || []).length)} آیتم</small>
    </div>`).join('')
    : '<div class="empty"><h3>پیش‌نویسی نیست</h3><p>از صندوق ورودی یک آیتم را به مقاله تبدیل کن.</p></div>');
  list.querySelectorAll('[data-draft]').forEach(el => el.onclick = () => { activeDraftId = el.dataset.draft; renderDrafts(); });
  const weekly = $('#scheduleWeekly');
  if (weekly) weekly.onclick = async () => {
    if (!confirm('پیش‌نویس‌های منتشرنشده از فردا، هفته‌ای یکی، زمان‌بندی شوند؟')) return;
    try {
      const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await api('/api/drafts/schedule-weekly', {
        method: 'POST',
        body: JSON.stringify({ draftIds: unpublished.map(d => d.id), startAt: start.toISOString() }),
      });
      toast('صف انتشار هفتگی ساخته شد'); await refresh();
    } catch (e) { toast(e.message, true); }
  };
  const d = drafts.find(x => x.id === activeDraftId) || drafts[0];
  const ed = $('#draftEditor');
  if (!d) { ed.innerHTML = '<div class="empty"><div class="empty-art"></div><h3>پیش‌نویسی انتخاب نشده</h3><p>از صندوق ورودی روی «تبدیل به مقاله» بزن یا چند آیتم را ترکیب کن.</p></div>'; return; }
  activeDraftId = d.id;
  const related = items.filter(item => !(d.itemIds || []).includes(item.id)
    && (item.category === d.category || (item.tags || []).some(t => (d.tags || []).includes(t)))).slice(0, 6);
  const scheduleValue = d.scheduledAt ? new Date(d.scheduledAt).toISOString().slice(0, 16) : '';
  ed.innerHTML = `
    <div class="publish-status">
      <b>${esc(draftStatusLabel(d))}</b>
      ${d.publishUrl ? `<a href="${esc(d.publishUrl)}" target="_blank" rel="noopener" dir="ltr">${esc(d.publishUrl)}</a>` : ''}
      ${d.lastPublishError ? `<p class="hint error-text">آخرین خطای انتشار: ${esc(d.lastPublishError)}</p>` : ''}
    </div>
    <label>عنوان<input id="eTitle" value="${esc(d.title)}"></label>
    <div class="grid2">
      <label>اسلاگ<input id="eSlug" value="${esc(d.slug)}" dir="ltr"></label>
      <label>دسته<input id="eCategory" value="${esc(d.category || '')}"></label>
    </div>
    <label>برچسب‌ها (با ویرگول)<input id="eTags" value="${esc((d.tags || []).join('، '))}"></label>
    <label>خلاصهٔ مطلب<textarea id="eExcerpt" rows="2">${esc(d.excerpt || '')}</textarea></label>
    <label>توضیح متا (سئو)<textarea id="eMeta" rows="2">${esc(d.metaDescription || '')}</textarea></label>
    <label>متن مقاله (Markdown)<textarea id="eBody" rows="18">${esc(d.bodyMarkdown)}</textarea></label>
    <details class="editor-details">
      <summary>نسخهٔ انگلیسی (اختیاری)</summary>
      <label>English title<input id="eEnTitle" value="${esc(d.enTitle || '')}" dir="ltr"></label>
      <label>English excerpt<textarea id="eEnExcerpt" rows="2" dir="ltr">${esc(d.enExcerpt || '')}</textarea></label>
      <label>English body (Markdown)<textarea id="eEnBody" rows="10" dir="ltr">${esc(d.enBodyMarkdown || '')}</textarea></label>
    </details>
    <details class="editor-details">
      <summary>پیش‌نمایش مقاله</summary>
      <article class="article-preview" id="articlePreview">${mdPreview(d.bodyMarkdown)}</article>
      ${d.enBodyMarkdown ? `<article class="article-preview" dir="ltr">${mdPreview(d.enBodyMarkdown)}</article>` : ''}
    </details>
    ${(d.sources || []).length ? `<p class="hint">منابع ذکرشده: ${d.sources.map(esc).join(' | ')}</p>` : ''}
    ${related.length ? `<div class="related-box"><h4>ترفندهای مرتبط برای مقالهٔ جامع</h4>
      ${related.map(item => `<div class="related-row"><span>${esc((item.analysis && item.analysis.title) || item.title)}</span><button class="mini-btn" type="button" data-add-related="${item.id}">افزودن</button></div>`).join('')}
    </div>` : ''}
    <div class="related-box">
      <h4>لینک داخلی از مقاله‌های سایت</h4>
      <button class="mini-btn" type="button" id="loadInternalLinks">پیشنهاد لینک داخلی</button>
      <div id="internalLinks"></div>
    </div>
    <div class="grid2">
      <label>زمان انتشار<input id="eSchedule" type="datetime-local" value="${scheduleValue}"></label>
      <label class="check"><input type="checkbox" id="eIncludeEnglish"> بازنویسی AI نسخهٔ انگلیسی هم بسازد</label>
    </div>
    <div class="row">
      <button class="btn" id="eSave">ذخیرهٔ پیش‌نویس</button>
      <button class="btn" id="eRewrite">بازنویسی AI</button>
      <button class="btn primary" id="ePublish">${d.status === 'published' ? 'به‌روزرسانی روی mgandomi.ir' : 'انتشار روی mgandomi.ir'}</button>
      ${d.status === 'published' ? '<button class="btn ghost" id="eUnpublish">برداشتن از سایت</button>' : ''}
      <button class="btn ghost" id="eScheduleBtn">${d.status === 'scheduled' ? 'لغو زمان‌بندی' : 'زمان‌بندی انتشار'}</button>
      <button class="btn ghost" id="ePublishStatus">چک وضعیت زنده</button>
      <a class="btn" href="/api/drafts/${d.id}/export.md" download>دانلود Markdown</a>
      <button class="btn danger" id="eDelete">حذف پیش‌نویس</button>
    </div>
    <p class="hint">قبل از انتشار بازبینی کن و تجربهٔ شخصی‌ات را اضافه کن؛ متن بازنویسی است و منبع ذکر شده. بعد از انتشار، build خودکار سایت چند دقیقه طول می‌کشد.</p>`;
  const collect = () => ({
    title: $('#eTitle').value, slug: $('#eSlug').value, category: $('#eCategory').value,
    tags: $('#eTags').value.split(/[،,]/).map(s => s.trim()).filter(Boolean),
    excerpt: $('#eExcerpt').value, metaDescription: $('#eMeta').value, bodyMarkdown: $('#eBody').value,
    enTitle: $('#eEnTitle').value, enExcerpt: $('#eEnExcerpt').value, enBodyMarkdown: $('#eEnBody').value,
  });
  $('#eBody').addEventListener('input', e => { $('#articlePreview').innerHTML = mdPreview(e.target.value); });
  ed.querySelectorAll('[data-add-related]').forEach(btn => btn.onclick = async () => {
    const item = items.find(x => x.id === btn.dataset.addRelated);
    if (!item) return;
    const a = item.analysis || {};
    const section = `\n\n## ${a.title || item.title}\n\n${a.summary || ''}\n${a.practicalTip ? `\n> **نکتهٔ عملی:** ${a.practicalTip}\n` : ''}${item.sourceUrl ? `\n*منبع الهام: ${item.author ? '@' + item.author.replace(/^@/, '') + ' — ' : ''}${item.sourceUrl}*\n` : ''}`;
    try {
      await api('/api/drafts/' + d.id, {
        method: 'PATCH',
        body: JSON.stringify({ ...collect(), bodyMarkdown: collect().bodyMarkdown + section, itemIds: [...(d.itemIds || []), item.id] }),
      });
      toast('ترفند مرتبط اضافه شد'); await refresh();
    } catch (e) { toast(e.message, true); }
  });
  $('#loadInternalLinks').onclick = async () => {
    const box = $('#internalLinks');
    box.innerHTML = '<p class="hint">در حال خواندن مقاله‌های سایت…</p>';
    try {
      const data = await api('/api/site-publish/articles');
      const words = new Set([...(d.tags || []), d.category].filter(Boolean));
      const scored = data.articles
        .filter(a => a.slug !== d.slug)
        .map(a => ({ ...a, score: [...words].filter(w => (a.title + ' ' + a.excerpt).includes(w)).length }))
        .sort((a, b) => b.score - a.score).slice(0, 6);
      box.innerHTML = scored.length ? scored.map(a => `
        <div class="related-row"><span>${esc(a.title)}</span>
        <button class="mini-btn" type="button" data-internal-link="${esc(a.url)}" data-internal-title="${esc(a.title)}">درج لینک</button></div>`).join('')
        : '<p class="hint">مقاله‌ای روی سایت پیدا نشد.</p>';
      box.querySelectorAll('[data-internal-link]').forEach(btn => btn.onclick = () => {
        const body = $('#eBody');
        body.value += `\n\nبرای مطالعهٔ بیشتر: [${btn.dataset.internalTitle}](${btn.dataset.internalLink})\n`;
        $('#articlePreview').innerHTML = mdPreview(body.value);
        toast('لینک داخلی درج شد؛ ذخیره را بزن');
      });
    } catch (e) { box.innerHTML = `<p class="hint error-text">${esc(e.message)}</p>`; }
  };
  $('#eSave').onclick = async () => { try { await api('/api/drafts/' + d.id, { method: 'PATCH', body: JSON.stringify(collect()) }); toast('ذخیره شد'); await refresh(); } catch (e) { toast(e.message, true); } };
  $('#eRewrite').onclick = async (e) => {
    const btn = e.currentTarget;
    try {
      btn.disabled = true; btn.textContent = 'در حال بازنویسی…';
      await api(`/api/drafts/${d.id}/rewrite`, {
        method: 'POST',
        body: JSON.stringify({ draft: collect(), includeEnglish: $('#eIncludeEnglish').checked }),
      });
      toast('بازنویسی AI آماده شد'); await refresh();
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; btn.textContent = 'بازنویسی AI'; }
  };
  $('#ePublish').onclick = async (e) => {
    const data = collect();
    const url = `https://mgandomi.ir/fa/blog/${data.slug}/`;
    if (!confirm(`مقاله «${data.title}» روی سایت منتشر شود؟\n${url}`)) return;
    const btn = e.currentTarget;
    try {
      btn.disabled = true; btn.textContent = 'در حال انتشار…';
      const r = await api(`/api/drafts/${d.id}/publish`, { method: 'POST', body: JSON.stringify(data) });
      toast('منتشر شد؛ build سایت چند دقیقه طول می‌کشد: ' + r.url);
      await refresh();
    } catch (err) { toast(err.message, true); await refresh(false); }
    finally { btn.disabled = false; }
  };
  const unpublish = $('#eUnpublish');
  if (unpublish) unpublish.onclick = async () => {
    if (!confirm('مقاله از mgandomi.ir برداشته شود؟ پیش‌نویس در ترفند‌یار می‌ماند.')) return;
    try { await api(`/api/drafts/${d.id}/unpublish`, { method: 'POST' }); toast('از سایت برداشته شد'); await refresh(); }
    catch (e) { toast(e.message, true); }
  };
  $('#eScheduleBtn').onclick = async () => {
    try {
      if (d.status === 'scheduled') {
        await api(`/api/drafts/${d.id}/schedule`, { method: 'POST', body: JSON.stringify({ scheduledAt: null }) });
        toast('زمان‌بندی لغو شد');
      } else {
        const value = $('#eSchedule').value;
        if (!value) { toast('اول تاریخ و ساعت انتشار را انتخاب کن', true); return; }
        await api(`/api/drafts/${d.id}/schedule`, {
          method: 'POST',
          body: JSON.stringify({ draft: collect(), scheduledAt: new Date(value).toISOString() }),
        });
        toast('انتشار زمان‌بندی شد');
      }
      await refresh();
    } catch (e) { toast(e.message, true); }
  };
  $('#ePublishStatus').onclick = async () => {
    try {
      const r = await api(`/api/drafts/${d.id}/publish-status`);
      toast(r.status.state === 'live' ? 'مقاله زنده است: ' + r.status.url
        : r.status.state === 'waiting_build' ? 'در ریپو هست؛ build سایت هنوز تمام نشده'
        : 'مقاله روی سایت نیست');
    } catch (e) { toast(e.message, true); }
  };
  $('#eDelete').onclick = async () => { if (confirm('پیش‌نویس حذف شود؟')) { await api('/api/drafts/' + d.id, { method: 'DELETE' }); activeDraftId = null; await refresh(); } };
}

let telegramPairingTimer = null;
function renderTelegramPairing() {
  const box = $('#telegramPairing');
  if (!box || !statusInfo) return;
  const tg = statusInfo.telegram;
  if (!tg.configured) {
    box.innerHTML = `<h3>اتصال تلگرام</h3>
      <p>توکن بات هنوز در <code>.env</code> نیست. توکن را یک بار آنجا بگذار و سرویس را بالا بیاور؛ اتصال حساب تلگرامت بعدش از همین‌جا و بدون ویرایش <code>.env</code> انجام می‌شود.</p>`;
    return;
  }
  if (tg.paired) {
    box.innerHTML = `<h3>اتصال تلگرام</h3>
      <p>حساب ${tg.ownerName ? '<b>' + esc(tg.ownerName) + '</b> ' : ''}با شناسهٔ <span dir="ltr">${esc(tg.ownerId)}</span> وصل است. فقط همین حساب می‌تواند به بات خوراک بدهد؛ برای عوض‌کردن حساب، اول اتصال را قطع کن.</p>
      <div class="row"><button class="btn ghost" id="telegramDisconnect" type="button">قطع اتصال این حساب</button></div>`;
    $('#telegramDisconnect').onclick = async () => {
      if (!confirm('اتصال حساب تلگرام قطع شود؟ بعدش تا اتصال دوباره، بات پیام‌ها را ثبت نمی‌کند.')) return;
      try { await api('/api/telegram/owner', { method: 'DELETE' }); toast('اتصال تلگرام قطع شد'); await refresh(false); }
      catch (e) { toast(e.message, true); }
    };
    return;
  }
  box.innerHTML = `<h3>اتصال تلگرام</h3>
    <p>${tg.allowlistConfigured
      ? 'شناسهٔ مجاز از <code>.env</code> خوانده می‌شود. اگر خواستی، می‌توانی حساب را از همین‌جا هم وصل کنی تا دیگر به آن عدد وابسته نباشی.'
      : 'حسابت هنوز وصل نیست. دکمه را بزن، لینک تلگرام باز می‌شود و با زدن Start شناسه‌ات خودکار ثبت می‌شود؛ نه ویرایش <code>.env</code> لازم است، نه ری‌استارت.'}</p>
    <div class="row"><button class="btn primary" id="telegramConnect" type="button">اتصال حساب تلگرام من</button></div>
    <p class="hint" id="telegramPairingHint" aria-live="polite"></p>`;
  $('#telegramConnect').onclick = async (e) => {
    const btn = e.currentTarget;
    try {
      btn.disabled = true;
      const data = await api('/api/telegram/pairing', { method: 'POST' });
      const hint = $('#telegramPairingHint');
      if (data.pairingUrl) {
        window.open(data.pairingUrl, '_blank', 'noopener');
        hint.textContent = 'تلگرام باز شد؛ Start را بزن تا اتصال کامل شود. این صفحه خودش وضعیت را چک می‌کند.';
      } else {
        hint.textContent = (data.note || '') + ' این دستور را برای بات بفرست: ' + data.pairCommand;
      }
      clearInterval(telegramPairingTimer);
      let tries = 0;
      telegramPairingTimer = setInterval(async () => {
        tries++;
        await refresh(false);
        if (statusInfo && statusInfo.telegram.paired) {
          clearInterval(telegramPairingTimer);
          toast('حساب تلگرام وصل شد');
        } else if (tries >= 40) clearInterval(telegramPairingTimer);
      }, 3000);
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; }
  };
}


function renderSitePublish() {
  const box = $('#sitePublishCard');
  if (!box || !statusInfo || !statusInfo.sitePublish) return;
  const sp = statusInfo.sitePublish;
  box.innerHTML = `<h3>انتشار روی mgandomi.ir</h3>
    <p>مقاله‌های استودیوی بلاگ مستقیم در ریپوی سایت کامیت می‌شوند و build خودکار سایت آن‌ها را منتشر می‌کند. توکن محدود GitHub فقط همین‌جا وارد می‌شود، رمزگذاری‌شده می‌ماند و به مرورگر برگردانده نمی‌شود.</p>
    <div class="grid2">
      <label>مالک ریپو<input id="spOwner" value="${esc(sp.owner)}" dir="ltr"></label>
      <label>نام ریپو<input id="spRepo" value="${esc(sp.repo)}" dir="ltr"></label>
      <label>برنچ<input id="spBranch" value="${esc(sp.branch)}" dir="ltr"></label>
      <label>دامنه<input id="spDomain" value="${esc(sp.domain)}" dir="ltr"></label>
    </div>
    <label>توکن محدود GitHub<input id="spToken" type="password" dir="ltr" autocomplete="new-password"
      placeholder="${sp.hasToken ? 'توکن ذخیره شده؛ خالی یعنی همان بماند' : 'Fine-grained token با دسترسی Contents: Read and write فقط روی ریپوی سایت'}"></label>
    ${sp.hasToken ? '<label class="check"><input type="checkbox" id="spClearToken"> توکن ذخیره‌شده حذف شود</label>' : ''}
    <p class="hint" id="spResult" aria-live="polite">${sp.lastTest ? esc(sp.lastTest.message) : ''}</p>
    <div class="row">
      <button class="btn primary" id="spSave" type="button">ذخیرهٔ تنظیمات انتشار</button>
      <button class="btn ghost" id="spTest" type="button">تست اتصال به ریپوی سایت</button>
    </div>`;
  const collect = () => ({
    owner: $('#spOwner').value, repo: $('#spRepo').value, branch: $('#spBranch').value,
    domain: $('#spDomain').value, token: $('#spToken').value,
    clearToken: !!($('#spClearToken') && $('#spClearToken').checked),
  });
  $('#spSave').onclick = async () => {
    try {
      await api('/api/site-publish/settings', { method: 'PUT', body: JSON.stringify(collect()) });
      toast('تنظیمات انتشار ذخیره شد'); await refresh(false);
    } catch (e) { toast(e.message, true); }
  };
  $('#spTest').onclick = async () => {
    try {
      await api('/api/site-publish/settings', { method: 'PUT', body: JSON.stringify(collect()) });
      const r = await api('/api/site-publish/test', { method: 'POST' });
      $('#spResult').textContent = r.result.message;
      toast(r.result.message, !r.result.ok);
      await refresh(false);
    } catch (e) { toast(e.message, true); }
  };
}

function renderSettings() {
  if (!statusInfo) return;
  const s = statusInfo;
  const card = (grad, title, desc, ok, label) => `
    <div class="setting-card"><div class="mini-icon ${grad}"></div><h3>${title}</h3><p>${desc}</p>
    <span class="status-dot ${ok ? 'ok' : ''}">${label}</span></div>`;
  renderTelegramPairing();
  renderSitePublish();
  $('#settingsGrid').innerHTML = [
    card('grad-purple', 'مدل زبانی (LLM)',
      s.llm.configured ? `${s.llm.source === 'panel' ? 'پروفایل فعال پنل' : 'تنظیمات .env'}: ${esc(s.llm.profileName || s.llm.baseUrl)} با مدل ${esc(s.llm.model)}` : 'کلیدی تنظیم نشده؛ تحلیل آفلاین فعال است. از بخش مدیریت LLM یک پروفایل بساز یا کلید را در .env بگذار.',
      s.llm.configured, s.llm.configured ? 'تحلیل LLM فعال' : 'حالت آفلاین'),
    card('grad-blue', 'بات تلگرام',
      s.telegram.paired
        ? `حساب ${esc(s.telegram.ownerName || s.telegram.ownerId)} وصل است؛ لینک یا متن را برای بات بفرست تا مستقیم وارد صندوق شود.`
        : 'لینک یا متن را برای بات بفرست تا مستقیم وارد صندوق شود. توکن در .env است و اتصال حساب از کارت بالای همین صفحه انجام می‌شود.',
      s.telegram.configured && (s.telegram.paired || s.telegram.allowlistConfigured),
      !s.telegram.configured ? 'توکن تنظیم نشده' : s.telegram.paired ? 'حساب وصل است' : s.telegram.allowlistConfigured ? 'شناسه از .env' : 'منتظر اتصال حساب'),
    card('grad-pink', 'پیج جدای اینستاگرام',
      'فقط با API رسمی و اکانت Professional؛ پست/ریل شیرشده با وبهوک می‌رسد.',
      s.instagram.verifyToken, s.instagram.verifyToken ? 'verify token تنظیم شده' : 'تنظیم نشده'),
    card('grad-teal', 'دانلود و ترنسکریپت',
      `رونویسی: ${esc(s.transcribe.provider)}${s.transcribe.configured ? ' آماده' : ' تنظیم نیست'} · TinyASR: ${s.tools.tinyasr && s.tools.tinyasr.available ? 'موجود' : 'نصب نیست'} · yt-dlp: ${s.tools.ytdlp.available ? 'موجود' : 'نصب نیست'} · ffmpeg: ${s.tools.ffmpeg.available ? 'موجود' : 'نصب نیست'} · کوکی: ${s.tools.cookiesFileConfigured ? 'تنظیم شده' : 'تنظیم نشده'}`,
      s.transcribe.configured, s.transcribe.configured ? 'رونویسی آماده' : 'fallback دستی فعال'),
    card('grad-amber', 'محافظت پنل',
      s.adminProtected ? 'با ADMIN_TOKEN محافظت می‌شود.' : 'ADMIN_TOKEN تنظیم نشده؛ روی سرور عمومی حتماً تنظیمش کن.',
      s.adminProtected, s.adminProtected ? 'محافظت فعال' : 'بدون توکن (فقط محلی)'),
    card('grad-green', 'مصرف و هزینهٔ LLM',
      stats ? `${fa(stats.usage.llmCalls)} فراخوانی، ${fa(stats.usage.promptTokens + stats.usage.completionTokens)} توکن، برآورد $${stats.usage.estimatedCostUsd}` : '',
      true, 'برآورد تقریبی'),
  ].join('');
}

function llmPreset() {
  return llmSettings && llmSettings.presets.find(p => p.id === $('#llmProvider').value);
}
function fillLlmForm(profile = null) {
  const preset = profile
    ? llmSettings.presets.find(p => p.id === profile.provider)
    : llmSettings.presets[0];
  $('#llmProfileId').value = profile ? profile.id : '';
  $('#llmProvider').value = profile ? profile.provider : preset.id;
  $('#llmName').value = profile ? profile.name : preset.name;
  $('#llmBaseUrl').value = profile ? profile.baseUrl : preset.baseUrl;
  $('#llmModel').value = profile ? profile.model : preset.model;
  $('#llmVisionModel').value = profile ? profile.visionModel || '' : '';
  $('#llmApiKey').value = '';
  $('#llmApiKey').placeholder = profile && profile.hasApiKey
    ? 'کلید ذخیره شده؛ خالی یعنی همان بماند'
    : 'کلید API همین ارائه‌دهنده';
  $('#llmInputPrice').value = profile ? profile.inputPrice : preset.inputPrice;
  $('#llmOutputPrice').value = profile ? profile.outputPrice : preset.outputPrice;
  $('#llmActivate').checked = profile ? profile.active : true;
  $('#llmClearKey').checked = false;
  $('#llmClearKeyWrap').hidden = !(profile && profile.hasApiKey);
  $('#llmCancel').hidden = !profile;
  $('#llmSave').textContent = profile ? 'ذخیرهٔ تغییرات' : 'ذخیرهٔ پروفایل';
  $('#llmPresetNote').textContent = preset && preset.note ? preset.note : '';
  $('#llmTestResult').textContent = '';
}
function renderLlmManager() {
  const list = $('#llmProfileList');
  if (!llmSettings) {
    $('#llmEffective').textContent = 'مدیریت LLM در دسترس نیست؛ روی سرور عمومی ADMIN_TOKEN لازم است.';
    list.innerHTML = '';
    return;
  }
  const eff = llmSettings.effective;
  $('#llmEffective').textContent = eff.configured
    ? `فعال: ${eff.profileName || (eff.source === 'env' ? 'تنظیمات .env' : eff.baseUrl)} · مدل ${eff.model}`
    : 'هیچ LLM فعالی تنظیم نشده؛ تحلیل آفلاین اجرا می‌شود.';
  const provider = $('#llmProvider');
  if (!provider.options.length) {
    provider.innerHTML = llmSettings.presets.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    fillLlmForm();
  }
  list.innerHTML = llmSettings.profiles.length ? llmSettings.profiles.map(profile => `
    <article class="llm-profile ${profile.active ? 'active' : ''}">
      <h4>${esc(profile.name)} ${profile.active ? '<span class="chip">فعال</span>' : ''}</h4>
      <p dir="ltr">${esc(profile.baseUrl)}</p>
      <p>مدل: <span dir="ltr">${esc(profile.model)}</span>${profile.visionModel ? ` · Vision: <span dir="ltr">${esc(profile.visionModel)}</span>` : ''}</p>
      <p>${profile.hasApiKey ? 'کلید ذخیره و رمزگذاری شده' : profile.keyUnavailable ? 'کلید قبلی با سکرت فعلی خوانا نیست؛ دوباره واردش کن' : 'کلید ندارد'}${profile.lastTest ? ` · آخرین تست: ${profile.lastTest.ok ? 'موفق' : 'ناموفق'}، ${esc(profile.lastTest.message)}` : ''}</p>
      <div class="row">
        ${profile.active ? '' : `<button class="mini-btn" data-llm-act="activate" data-id="${profile.id}">فعال کن</button>`}
        <button class="mini-btn" data-llm-act="test" data-id="${profile.id}">تست اتصال</button>
        <button class="mini-btn" data-llm-act="edit" data-id="${profile.id}">ویرایش</button>
        <button class="mini-btn" data-llm-act="delete" data-id="${profile.id}">حذف</button>
      </div>
    </article>`).join('')
    : '<div class="llm-profile"><h4>هنوز پروفایلی نیست</h4><p>از فرم روبه‌رو AvalAI یا هر ارائه‌دهندهٔ OpenAI-compatible را اضافه کن. تنظیمات .env فعلاً fallback است.</p></div>';
  list.querySelectorAll('[data-llm-act]').forEach(btn => btn.onclick = async () => {
    const profile = llmSettings.profiles.find(p => p.id === btn.dataset.id);
    try {
      btn.disabled = true;
      if (btn.dataset.llmAct === 'edit') { fillLlmForm(profile); return; }
      if (btn.dataset.llmAct === 'delete' && !confirm(`پروفایل «${profile.name}» حذف شود؟`)) return;
      const path = btn.dataset.llmAct === 'delete'
        ? '/api/llm/profiles/' + profile.id
        : `/api/llm/profiles/${profile.id}/${btn.dataset.llmAct}`;
      const method = btn.dataset.llmAct === 'delete' ? 'DELETE' : 'POST';
      const data = await api(path, { method });
      llmSettings = data;
      if (data.result) toast(data.result.message, !data.result.ok);
      else toast(btn.dataset.llmAct === 'delete' ? 'پروفایل حذف شد' : 'پروفایل فعال شد');
      await refresh(false);
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });
}
function collectLlmForm() {
  return {
    provider: $('#llmProvider').value,
    name: $('#llmName').value,
    baseUrl: $('#llmBaseUrl').value,
    model: $('#llmModel').value,
    visionModel: $('#llmVisionModel').value,
    apiKey: $('#llmApiKey').value,
    inputPrice: Number($('#llmInputPrice').value || 0),
    outputPrice: Number($('#llmOutputPrice').value || 0),
    activate: $('#llmActivate').checked,
    clearApiKey: $('#llmClearKey').checked,
  };
}

async function refresh(rerenderInbox = true) {
  const [itemsData, statsData, draftsData, statusData] = await Promise.all([
    api('/api/items'), api('/api/stats'), api('/api/drafts'), api('/api/status'),
  ]);
  items = itemsData.items; stats = statsData.stats; drafts = draftsData.drafts; statusInfo = statusData;
  try { llmSettings = await api('/api/llm/settings'); } catch { llmSettings = null; }
  renderDashboard(); renderDrafts(); renderSettings(); renderLlmManager();
  if (rerenderInbox) await renderInbox();
}

// رویدادها
$$('.nav-btn[data-view]').forEach(b => b.addEventListener('click', () => goto(b.dataset.view)));
$$('[data-goto]').forEach(b => b.addEventListener('click', () => goto(b.dataset.goto)));
const openAdd = () => { $('#addModal').hidden = false; };
$('#openAdd').addEventListener('click', openAdd);
$$('[data-open-add]').forEach(b => b.addEventListener('click', openAdd));
$$('#addModal [data-close]').forEach(b => b.addEventListener('click', () => { $('#addModal').hidden = true; }));
$('#addModal').addEventListener('click', e => { if (e.target.id === 'addModal') e.target.hidden = true; });
$$('.tab').forEach(t => t.addEventListener('click', () => {
  $$('.tab').forEach(x => x.classList.toggle('active', x === t));
  $$('.tab-pane').forEach(p => { p.hidden = p.dataset.pane !== t.dataset.tab; });
}));
$('#addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const isDm = !$('.tab-pane[data-pane="dm"]').hidden;
  const payload = isDm
    ? { sourceType: 'dm', sourceUrl: fd.get('dmSourceUrl'), rawText: fd.get('dmText'),
        leadMagnet: { keyword: fd.get('keyword'), dmText: fd.get('dmText'), links: [] } }
    : { sourceUrl: fd.get('sourceUrl'), title: fd.get('title'), caption: fd.get('caption'), transcript: fd.get('transcript') };
  $('#addSubmit').disabled = true; $('#addSubmit').textContent = 'در حال تحلیل…';
  try {
    const r = await api('/api/items', { method: 'POST', body: JSON.stringify(payload) });
    toast(r.duplicate ? 'این مورد قبلاً ذخیره شده بود (تکراری)' : 'ذخیره و تحلیل شد');
    $('#addModal').hidden = true; e.target.reset();
    await refresh(); goto('inbox');
  } catch (err) { toast(err.message, true); }
  $('#addSubmit').disabled = false; $('#addSubmit').textContent = 'ذخیره و تحلیل کن';
});
['fSearch', 'fCategory', 'fStatus', 'fPublish', 'fSource', 'fFav', 'fReview', 'fSort'].forEach(id =>
  $('#' + id).addEventListener('input', () => renderInbox().catch(e => toast(e.message, true))));
$('#combineBtn').addEventListener('click', async () => {
  try {
    const r = await api('/api/drafts', { method: 'POST', body: JSON.stringify({ itemIds: [...selected] }) });
    selected.clear(); activeDraftId = r.draft.id;
    toast('مقالهٔ جامع ساخته شد'); await refresh(); goto('blog');
  } catch (e) { toast(e.message, true); }
});
$('#themeToggle').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.documentElement.dataset.theme = dark ? '' : 'dark';
  localStorage.setItem('tarfandyar_theme', dark ? 'light' : 'dark');
});
if (localStorage.getItem('tarfandyar_theme') === 'dark') document.documentElement.dataset.theme = 'dark';
$('#wipeBtn').addEventListener('click', async () => {
  if (!confirm('همهٔ آیتم‌ها و پیش‌نویس‌ها حذف شوند؟')) return;
  await api('/api/reset', { method: 'POST', body: JSON.stringify({ seed: false }) });
  selected.clear(); activeDraftId = null; toast('از صفر شروع شد'); await refresh();
});
$('#reseedBtn').addEventListener('click', async () => {
  await api('/api/reset', { method: 'POST', body: JSON.stringify({ seed: true }) });
  toast('دادهٔ دمو برگشت'); await refresh();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('#addModal').hidden = true; $('#drawer').hidden = true; $('#drawerBackdrop').hidden = true; }
});

$('#llmProvider').addEventListener('change', () => {
  const preset = llmPreset();
  if (!preset) return;
  if (!$('#llmProfileId').value) {
    $('#llmName').value = preset.name;
    $('#llmBaseUrl').value = preset.baseUrl;
    $('#llmModel').value = preset.model;
    $('#llmInputPrice').value = preset.inputPrice;
    $('#llmOutputPrice').value = preset.outputPrice;
  }
  $('#llmPresetNote').textContent = preset.note || '';
});
$('#llmForm').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#llmProfileId').value;
  $('#llmSave').disabled = true;
  try {
    llmSettings = await api(id ? '/api/llm/profiles/' + id : '/api/llm/profiles', {
      method: id ? 'PATCH' : 'POST', body: JSON.stringify(collectLlmForm()),
    });
    toast('پروفایل LLM ذخیره شد');
    fillLlmForm();
    await refresh(false);
  } catch (err) { toast(err.message, true); }
  $('#llmSave').disabled = false;
});
$('#llmTest').addEventListener('click', async () => {
  const form = collectLlmForm();
  $('#llmTest').disabled = true;
  $('#llmTestResult').textContent = 'در حال تست اتصال…';
  try {
    const data = await api('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify({ profileId: $('#llmProfileId').value || null, baseUrl: form.baseUrl, model: form.model, apiKey: form.apiKey }),
    });
    $('#llmTestResult').textContent = data.result.message;
    toast(data.result.message, !data.result.ok);
  } catch (err) {
    $('#llmTestResult').textContent = err.message;
    toast(err.message, true);
  }
  $('#llmTest').disabled = false;
});
$('#llmCancel').addEventListener('click', () => fillLlmForm());
$('#llmUseEnv').addEventListener('click', async () => {
  try {
    llmSettings = await api('/api/llm/active', { method: 'POST', body: JSON.stringify({ profileId: null }) });
    toast('از این به بعد تنظیمات .env استفاده می‌شود');
    await refresh(false);
  } catch (e) { toast(e.message, true); }
});

refresh().catch(e => toast('خطا در بارگذاری: ' + e.message, true));
