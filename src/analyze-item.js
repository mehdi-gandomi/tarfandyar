'use strict';
const { analyzeOffline } = require('./analyzer');
const { analyzeWithLlm } = require('./llm');
const { ensureTranscript } = require('./transcribe');

/** تحلیل یک آیتم (LLM اگر کلید باشد، وگرنه آفلاین) و ذخیرهٔ نتیجه.
 *  قبل از تحلیل، دروازهٔ کفایت متن اجرا می‌شود: کپشن/متن کافی باشد،
 *  دانلود و رونویسی انجام نمی‌شود؛ ناکافی باشد و رسانه و ارائه‌دهنده
 *  باشد، اول رونویسی و بعد تحلیل روی متن کامل.
 *  بین سرور وب، وبهوک‌ها و polling تلگرام مشترک است تا منطق دو جا تکرار نشود. */
function createAnalyzeAndSave(store, env = process.env, opts = {}) {
  return async function analyzeAndSave(item) {
    const gate = await ensureTranscript(item, { env, ...opts });
    const effective = gate.item;
    let analysis;
    try { analysis = await analyzeWithLlm(effective, env, opts.fetchFn); }
    catch (e) {
      analysis = analyzeOffline(effective);
      analysis.llmError = String(e.message || e);
    }
    const patch = { analysis, category: analysis.category, tags: analysis.tags,
      transcriptStatus: gate.transcriptStatus, transcriptReason: gate.transcriptReason,
      links: [...new Set([...(effective.links || []), ...(analysis.links || [])])] };
    if (effective.transcript && effective.transcript !== item.transcript) patch.transcript = effective.transcript;
    if (!item.title) patch.title = analysis.title;
    return store.updateItem(item.id, patch);
  };
}

module.exports = { createAnalyzeAndSave };
