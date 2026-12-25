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
  return async function analyzeAndSave(item, callOpts = {}) {
    const merged = { ...opts, ...callOpts };
    const effectiveEnv = merged.getEnv ? merged.getEnv() : env;
    const gate = await ensureTranscript(item, { ...merged, env: effectiveEnv });
    const effective = gate.item;
    let analysis;
    try { analysis = await analyzeWithLlm(effective, effectiveEnv, merged.fetchFn); }
    catch (e) {
      analysis = analyzeOffline(effective);
      analysis.llmError = String(e.message || e);
    }
    // دستهٔ دستی مهدی قفل است؛ تحلیل مجدد بی‌صدا بازنویسی‌اش نمی‌کند،
    // مگر خودش صریحاً overwriteManualCategory را بفرستد.
    const keepManual = item.categoryManual && !merged.overwriteManualCategory;
    const patch = { analysis, category: keepManual ? item.category : analysis.category,
      categoryManual: keepManual ? true : false, tags: analysis.tags,
      transcriptStatus: gate.transcriptStatus, transcriptReason: gate.transcriptReason,
      links: [...new Set([...(effective.links || []), ...(analysis.links || [])])] };
    if (effective.transcript && effective.transcript !== item.transcript) patch.transcript = effective.transcript;
    if (!item.title) patch.title = analysis.title;
    return store.updateItem(item.id, patch);
  };
}

module.exports = { createAnalyzeAndSave };
