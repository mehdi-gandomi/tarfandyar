'use strict';
const { extractLinks } = require('./analyzer');

/** پارس آپدیت تلگرام → ورودی آیتم. متن، کپشن، لینک و فوروارد را می‌گیرد. */
function parseTelegramUpdate(update) {
  const msg = update && (update.message || update.edited_message || update.channel_post);
  if (!msg) return null;
  const text = msg.text || msg.caption || '';
  const links = extractLinks(text);
  const from = msg.from || {};
  const isDmForward = /^(دایرکت|dm)\s*[:：]/i.test(text.trim());
  return {
    sourceType: isDmForward ? 'dm' : 'telegram',
    title: text.split('\n')[0].replace(/^(دایرکت|dm)\s*[:：]\s*/i, '').slice(0, 90),
    rawText: text,
    sourceUrl: links.find(l => /instagram\.com\/(reel|p)\//.test(l)) || '',
    author: from.username || '',
    mediaType: msg.video ? 'video' : msg.photo ? 'photo' : msg.document ? 'file' : 'text',
    externalId: 'tg:' + msg.chat.id + ':' + msg.message_id,
    links,
    leadMagnet: isDmForward ? { keyword: '', dmText: text, links } : null,
  };
}

/** پارس وبهوک پیام اینستاگرام (API رسمی، اکانت Professional).
 *  پیوست‌های ig_post / ig_reel / reel / share و متن و مدیا را می‌شناسد. */
function parseInstagramWebhook(body) {
  const out = [];
  const entries = (body && body.entry) || [];
  for (const entry of entries) {
    for (const ev of entry.messaging || []) {
      const msg = ev.message;
      if (!msg || msg.is_echo) continue;
      const senderId = ev.sender && ev.sender.id ? String(ev.sender.id) : '';
      const attachments = msg.attachments || [];
      if (!attachments.length && msg.text) {
        const links = extractLinks(msg.text);
        out.push({
          sourceType: 'dm', mediaType: 'text',
          title: msg.text.split('\n')[0].slice(0, 90),
          rawText: msg.text, links,
          sourceUrl: links.find(l => /instagram\.com\/(reel|p)\//.test(l)) || '',
          externalId: msg.mid ? 'ig:' + msg.mid : '',
          leadMagnet: links.length ? { keyword: '', dmText: msg.text, links } : null,
          _senderId: senderId,
        });
        continue;
      }
      for (const att of attachments) {
        const p = att.payload || {};
        const type = att.type || '';
        const isPost = ['ig_post', 'post', 'share'].includes(type);
        const isReel = ['ig_reel', 'reel'].includes(type);
        out.push({
          sourceType: 'instagram',
          mediaType: isReel ? 'reel' : isPost ? 'post' : type || 'unknown',
          title: (p.title || '').split('\n')[0].slice(0, 90),
          caption: p.title || '',
          rawText: msg.text || '',
          sourceUrl: p.url || '',
          externalId: p.ig_post_media_id ? 'igmedia:' + p.ig_post_media_id
            : p.id ? 'igmedia:' + p.id
            : msg.mid ? 'ig:' + msg.mid + ':' + type : '',
          links: p.url ? [p.url] : [],
          _senderId: senderId,
        });
      }
    }
  }
  return out;
}

module.exports = { parseTelegramUpdate, parseInstagramWebhook };
