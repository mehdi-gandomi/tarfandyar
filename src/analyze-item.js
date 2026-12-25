'use strict';
const { analyzeOffline } = require('./analyzer');
const { analyzeWithLlm } = require('./llm');

/** تحلیل یک آیتم (LLM اگر کلید باشد، وگرنه آفلاین) و ذخیرهٔ نتیجه.
 *  بین سرور وب، وبهوک‌ها و polling تلگرام مشترک است تا منطق دو جا تکرار نشود. */
function createAnalyzeAndSave(store, env = process.env) {
  return async function analyzeAndSave(item) {
    let analysis;
    try { analysis = await analyzeWithLlm(item, env); }
    catch (e) {
      analysis = analyzeOffline(item);
      analysis.llmError = String(e.message || e);
    }
    const patch = { analysis, category: analysis.category, tags: analysis.tags,
      links: [...new Set([...(item.links || []), ...(analysis.links || [])])] };
    if (!item.title) patch.title = analysis.title;
    return store.updateItem(item.id, patch);
  };
}

module.exports = { createAnalyzeAndSave };
