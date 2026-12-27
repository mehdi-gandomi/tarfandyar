'use strict';
const { extractLinks } = require('./analyzer');

/** لینک‌های داخل entities تلگرام (لینک‌های مخفی زیر متن) را هم می‌گیرد. */
function entityLinks(msg) {
  const out = [];
  for (const e of [...(msg.entities || []), ...(msg.caption_entities || [])]) {
    if (e.type === 'text_link' && e.url) out.push(e.url);
    if (e.type === 'url') {
      const src = msg.text || msg.caption || '';
      const found = src.slice(e.offset, e.offset + e.length);
      if (found) out.push(found.startsWith('http') ? found : 'https://' + found);
    }
  }
  return out;
}

/** پارس آپدیت تلگرام → ورودی آیتم. متن، کپشن، لینک، فوروارد و مدیا را می‌گیرد.
 *  ویس/صدا/پیام ویدیویی: شناسهٔ فایل در فیلدهای داخلی _voice* می‌آید تا handler
 *  آن را دانلود و به رونویسی برساند؛ بقیهٔ مدیا (عکس/ویدیو/فایل) دانلود نمی‌شود. */
function parseTelegramUpdate(update) {
  const msg = update && (update.message || update.edited_message || update.channel_post);
  if (!msg || !msg.chat) return null;
  const text = msg.text || msg.caption || '';
  const links = [...new Set([...extractLinks(text), ...entityLinks(msg)])];
  const from = msg.from || {};
  const isForward = !!(msg.forward_origin || msg.forward_from || msg.forward_from_chat);
  const isDmForward = /^(دایرکت|dm)\s*[:：]/i.test(text.trim()) || (isForward && links.length > 0);
  const mediaType = msg.video ? 'video' : msg.photo ? 'photo' : msg.document ? 'file'
    : msg.voice ? 'voice' : msg.audio ? 'audio' : msg.video_note ? 'video_note' : 'text';
  const voiceFile = msg.voice || msg.audio || msg.video_note || null;
  const sourceUrl = links.find(l => /instagram\.com\/(reel|p|tv)\//.test(l)) || '';
  const origin = msg.forward_origin || {};
  const originChat = origin.chat || origin.sender_user || msg.forward_from_chat || msg.forward_from || {};
  return {
    sourceType: isDmForward ? 'dm' : 'telegram',
    title: text.split('\n')[0].replace(/^(دایرکت|dm)\s*[:：]\s*/i, '').slice(0, 90),
    rawText: text,
    caption: msg.caption || '',
    sourceUrl,
    author: originChat.username || from.username || '',
    mediaType,
    // اگر لینک اینستا یا متن داریم، dedupe بر اساس همان انجام می‌شود تا ارسال دوبارهٔ
    // همان لینک «تکراری» شناخته شود؛ برای مدیای بدون متن، شناسهٔ پیام ملاک است.
    externalId: (sourceUrl || text.trim()) ? '' : 'tg:' + msg.chat.id + ':' + msg.message_id,
    links,
    leadMagnet: isDmForward ? { keyword: '', dmText: text, links } : null,
    durationSeconds: voiceFile && voiceFile.duration ? Number(voiceFile.duration) : null,
    _userId: from.id ? String(from.id) : '',
    _userName: from.username || [from.first_name, from.last_name].filter(Boolean).join(' '),
    _chatId: msg.chat.id,
    _messageId: msg.message_id,
    _text: text,
    _isMedia: mediaType !== 'text',
    _voiceFileId: voiceFile && voiceFile.file_id ? String(voiceFile.file_id) : '',
    _voiceMime: voiceFile && voiceFile.mime_type ? String(voiceFile.mime_type) : '',
    _voiceDuration: voiceFile && voiceFile.duration ? Number(voiceFile.duration) : null,
    _voiceSize: voiceFile && voiceFile.file_size ? Number(voiceFile.file_size) : null,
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
