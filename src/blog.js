'use strict';
/** تولید پیش‌نویس بلاگ از یک آیتم یا ترکیب چند آیتم — بازنویسی، با ذکر منبع. */
function slugify(title, fallback) {
  const en = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return en.length >= 3 ? en.slice(0, 70) : fallback;
}
function sourceLine(item) {
  const parts = [];
  if (item.author) parts.push(`@${item.author.replace(/^@/, '')}`);
  if (item.sourceUrl) parts.push(item.sourceUrl);
  return parts.join(' — ');
}
function itemSection(item, headingLevel = '##') {
  const a = item.analysis || {};
  const lines = [`${headingLevel} ${a.title || item.title || 'بدون عنوان'}`, ''];
  if (a.summary) lines.push(a.summary, '');
  if (a.practicalTip) lines.push(`> **نکتهٔ عملی:** ${a.practicalTip}`, '');
  if (a.steps && a.steps.length) {
    lines.push('### مراحل', '');
    a.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    lines.push('');
  }
  if (a.tools && a.tools.length) lines.push(`**ابزارها:** ${a.tools.join('، ')}`, '');
  if (a.links && a.links.length) {
    lines.push('**لینک‌ها:**', '');
    a.links.forEach(l => lines.push(`- ${l}`));
    lines.push('');
  }
  const src = sourceLine(item);
  if (src) lines.push(`*منبع الهام: ${src}*`, '');
  return lines.join('\n');
}
function draftFromItems(items) {
  if (!items.length) throw new Error('حداقل یک آیتم برای پیش‌نویس لازم است');
  const single = items.length === 1;
  const first = items[0].analysis || {};
  const category = first.category || items[0].category || 'عمومی';
  const title = single
    ? (first.title || items[0].title || 'ترفند جدید')
    : `${items.length} ترفند کاربردی در ${category} که باید بلد باشی`;
  const tags = [...new Set(items.flatMap(i => (i.analysis && i.analysis.tags) || i.tags || []))].slice(0, 8);
  const intro = single
    ? (first.summary || '')
    : `در این مطلب ${items.length} نکته و ترفند کاربردی در حوزهٔ ${category} را که از منابع مختلف جمع کرده‌ام، یکجا و به زبان ساده آورده‌ام. هر مورد را خودم بررسی کرده‌ام و نکتهٔ عملی‌اش را جدا نوشته‌ام.`;
  const body = [
    `# ${title}`, '', intro, '',
    ...items.map(i => itemSection(i)),
    '## جمع‌بندی', '',
    single ? (first.nextAction || 'این ترفند را یک بار عملی تست کن و نتیجه را با دیگران به اشتراک بگذار.')
           : 'از بین این موارد، اول همان را اجرا کن که همین امروز به کارت می‌آید؛ بقیه را برای بعد نگه دار.',
    '',
    '<!-- پیش‌نویس ساخته‌شده با ترفند‌یار: قبل از انتشار بازبینی و تجربهٔ شخصی‌ات را اضافه کن. -->',
  ].join('\n');
  const excerpt = (first.summary || intro).slice(0, 180);
  return {
    itemIds: items.map(i => i.id),
    title,
    slug: slugify(title, 'tarfand-' + Date.now().toString(36)),
    excerpt,
    metaDescription: excerpt.slice(0, 155),
    category, tags,
    bodyMarkdown: body,
    sources: items.map(sourceLine).filter(Boolean),
  };
}
function draftToMarkdownFile(draft) {
  const fm = [
    '---',
    `title: "${String(draft.title).replace(/"/g, '\\"')}"`,
    `slug: ${draft.slug}`,
    `excerpt: "${String(draft.excerpt || '').replace(/"/g, '\\"')}"`,
    `metaDescription: "${String(draft.metaDescription || '').replace(/"/g, '\\"')}"`,
    `category: ${draft.category || ''}`,
    `tags: [${(draft.tags || []).join(', ')}]`,
    `status: ${draft.status}`,
    '---', '',
  ].join('\n');
  return fm + draft.bodyMarkdown + '\n';
}
module.exports = { draftFromItems, draftToMarkdownFile, slugify };
