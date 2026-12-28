'use strict';
/**
 * The platform's one door to Gemini.
 *
 * The key never lives in this repository or in the database: it is read from a
 * file outside the repo (path in ZENO_GEMINI_KEY_FILE, default
 * /tmp/zeno-db/gemini.key) that the vault writes. When that file is missing
 * every call fails with a clear "no key stored" error instead of returning a
 * made-up answer.
 *
 * Nothing here is used by a screen until a real key has been run once.
 */
const fs = require('node:fs');

const KEY_FILE = process.env.ZENO_GEMINI_KEY_FILE || '/tmp/zeno-db/gemini.key';
const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODEL = process.env.ZENO_GEMINI_MODEL || '';

function apiKey() {
  try {
    const raw = fs.readFileSync(KEY_FILE, 'utf8').trim();
    return raw || null;
  } catch (err) {
    return null;
  }
}

function available() {
  return Boolean(apiKey());
}

function missingKey() {
  const err = new Error('No Gemini API key is stored. Save it in the vault and write it to ' + KEY_FILE + '.');
  err.code = 'NO_GEMINI_KEY';
  return err;
}

async function call(path, { method = 'GET', body } = {}) {
  const key = apiKey();
  if (!key) throw missingKey();
  // A model that stalls must not hold the merchant's request open: every call
  // gets its own ceiling, so the fallback to the next model can actually run.
  let res;
  try {
    res = await fetch(`${API_ROOT}${path}`, {
      method,
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(Number(process.env.ZENO_GEMINI_TIMEOUT_MS || 20000))
    });
  } catch (err) {
    const timeout = new Error(`Gemini did not answer in time: ${err.message}`);
    timeout.code = 'GEMINI_TIMEOUT';
    throw timeout;
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (err) { json = null; }
  if (!res.ok) {
    const message = (json && json.error && json.error.message) || text.slice(0, 300) || `HTTP ${res.status}`;
    const err = new Error(`Gemini ${res.status}: ${message}`);
    err.code = 'GEMINI_HTTP';
    err.status = res.status;
    err.raw = text.slice(0, 2000);
    throw err;
  }
  return json;
}

/**
 * The models this key can actually use for text, best first. A key lists many
 * models and Google retires some for new keys, so the caller tries them in
 * order instead of trusting one name.
 */
async function modelCandidates() {
  if (DEFAULT_MODEL) return [DEFAULT_MODEL];
  const list = await call('/models?pageSize=200');
  const models = (list && list.models) || [];
  const NOT_TEXT = /tts|audio|embedding|embed|image|imagen|veo|aqa|live/i;
  const usable = models
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && !NOT_TEXT.test(m.name))
    .map((m) => m.name.replace(/^models\//, ''));
  const version = (name) => {
    const match = name.match(/gemini-(\d+(?:\.\d+)?)/);
    return match ? Number(match[1]) : 0;
  };
  const score = (name) => {
    let value = version(name) * 100;
    if (/flash-lite/i.test(name)) value += 20;
    if (/flash/i.test(name)) value += 15;
    if (/pro/i.test(name)) value += 5;
    if (/preview|exp/i.test(name)) value -= 10;
    return value;
  };
  // Aliases ending in -latest are the ones Google keeps current, and the
  // flash-lite alias answered when the numbered previews hung. Prefer them.
  const aliasRank = (name) => (name === 'gemini-flash-lite-latest' ? 3 : /-latest$/.test(name) ? 2 : 0);
  usable.sort((a, b) => aliasRank(b) - aliasRank(a) || score(b) - score(a));
  if (!usable.length) {
    const err = new Error('This key has no model that supports text generation.');
    err.code = 'NO_GEMINI_MODEL';
    throw err;
  }
  return usable.slice(0, 5);
}

/** The first model this key accepts, resolved once per process. */
let chosen = null;
async function resolveModel() {
  if (chosen) return chosen;
  const candidates = await modelCandidates();
  chosen = candidates[0];
  return chosen;
}

async function generate(prompt, { system = '', maxOutputTokens = 700, temperature = 0.6 } = {}) {
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens, temperature }
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  // Google retires model names for new keys, so try the key's own list in order
  // and only give up when every text model it offers has refused.
  const candidates = chosen ? [chosen].concat((await modelCandidates()).filter((m) => m !== chosen)) : await modelCandidates();
  let json = null;
  let model = null;
  let lastError = null;
  for (const candidate of candidates.slice(0, 5)) {
    try {
      json = await call(`/models/${encodeURIComponent(candidate)}:generateContent`, { method: 'POST', body });
      model = candidate;
      chosen = candidate;
      break;
    } catch (err) {
      lastError = err;
      // A retired model (404), an overloaded one (503) and a rate-limited one
      // (429) are all reasons to try the next model this key offers, not to fail
      // the merchant's request.
      if (err.code === 'GEMINI_TIMEOUT' || err.status === 404 || err.status === 429 || err.status === 503 || /no longer available|not found|not supported|high demand/i.test(err.message)) continue;
      throw err;
    }
  }
  if (!json) throw lastError || new Error('No Gemini model accepted the request.');
  const textOf = (payload) => {
    const answers = (payload && payload.candidates) || [];
    const parts = (answers[0] && answers[0].content && answers[0].content.parts) || [];
    return parts.map((p) => p.text || '').join('').trim();
  };
  let text = textOf(json);
  // An empty answer is not a result: try the next model before giving up.
  for (const candidate of candidates.slice(1, 5)) {
    if (text) break;
    try {
      const next = await call(`/models/${encodeURIComponent(candidate)}:generateContent`, { method: 'POST', body });
      const nextText = textOf(next);
      if (nextText) { text = nextText; model = candidate; chosen = candidate; }
    } catch (err) { /* keep trying the rest */ }
  }
  if (!text) {
    const err = new Error('Gemini returned no text from any model this key offers.');
    err.code = 'EMPTY_GEMINI_ANSWER';
    throw err;
  }
  return { text, model };
}


/** Gemini answers in light markdown; the screens show plain Arabic text. */
function plain(text) {
  return String(text || '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*\*\s+/gm, '• ')
    .replace(/^#{1,6}\s*/gm, '')
    .trim();
}

const ARABIC = 'اكتب بالعربية المصرية الواضحة، من غير مبالغة ولا كلام دعائي فارغ.';

/** 1) A product description from the name and the product's own images. */
async function describeProduct({ name, images = [], storeName = '', locale = 'ar' }) {
  const parts = [
    locale === 'en' ? 'Write a product description for an online store.' : 'اكتب وصف منتج لمتجر إلكتروني.',
    locale === 'en' ? `Product name: ${name}` : `اسم المنتج: ${name}`,
    storeName ? (locale === 'en' ? `Store: ${storeName}` : `المتجر: ${storeName}`) : '',
    locale === 'en' ? 'Return 3 short paragraphs: what it is, what it is for, and one practical detail. No emojis, no headings.' : 'رجّع ٣ فقرات قصيرة: إيه هو، لمين، وتفصيلة عملية واحدة. من غير إيموجي ولا عناوين.',
    locale === 'ar' ? ARABIC : ''
  ].filter(Boolean);
  const answer = await generate(parts.join('\n'), { system: locale === 'en' ? '' : ARABIC });
  return { ...answer, text: plain(answer.text) };
}

/** 2) A suggested reply to a customer message. */
async function suggestReply({ message, order = null, storeName = '', locale = 'ar' }) {
  const lines = [
    locale === 'en' ? 'Draft a reply the merchant can send to this customer.' : 'اكتب رد يقدر التاجر يبعته للعميل ده.',
    locale === 'en' ? `Customer message: ${message}` : `رسالة العميل: ${message}`,
    order ? (locale === 'en' ? `Order facts: ${JSON.stringify(order)}` : `بيانات الطلب: ${JSON.stringify(order)}`) : '',
    storeName ? (locale === 'en' ? `Store: ${storeName}` : `المتجر: ${storeName}`) : '',
    locale === 'en' ? 'Keep it short, warm and concrete. Do not promise anything the order facts do not support.' : 'خليه قصير ودافئ ومحدد. ما توعدش بحاجة مش موجودة في بيانات الطلب.',
    locale === 'ar' ? ARABIC : ''
  ].filter(Boolean);
  const answer = await generate(lines.join('\n'), { system: locale === 'en' ? '' : ARABIC });
  return { ...answer, text: plain(answer.text) };
}

/** 3) A written summary of a store's sales for a period, from real figures. */
async function summarizeSales({ from, to, figures = {}, storeName = '', locale = 'ar' }) {
  const lines = [
    locale === 'en' ? 'Write a short sales summary for the store owner from these real figures.' : 'اكتب ملخص مبيعات قصير لصاحب المتجر من الأرقام الحقيقية دي.',
    storeName ? (locale === 'en' ? `Store: ${storeName}` : `المتجر: ${storeName}`) : '',
    locale === 'en' ? `Period: ${from} to ${to}` : `الفترة: من ${from} إلى ${to}`,
    `${locale === 'en' ? 'Figures' : 'الأرقام'}: ${JSON.stringify(figures)}`,
    locale === 'en' ? 'Say what went up, what went down and one thing worth doing next. Never invent a number that is not in the figures.' : 'قول إيه اللي زاد وإيه اللي قل، وحاجة واحدة تستحق العمل عليها. ما تخترعش أي رقم مش موجود في الأرقام.',
    locale === 'ar' ? ARABIC : ''
  ].filter(Boolean);
  const answer = await generate(lines.join('\n'), { system: locale === 'en' ? '' : ARABIC });
  return { ...answer, text: plain(answer.text) };
}


/** 4) A product description plus price points, from the name, the cost and the category. */
async function describeAndPrice({ name, cost = null, category = '', storeName = '', locale = 'ar' }) {
  const lines = [
    locale === 'en' ? 'A merchant is adding a product. Write its description and suggest price points.' : 'تاجر بيضيف منتج. اكتب وصفه واقترح أسعار بيع.',
    locale === 'en' ? `Product name: ${name}` : `اسم المنتج: ${name}`,
    category ? (locale === 'en' ? `Category: ${category}` : `التصنيف: ${category}`) : '',
    cost ? (locale === 'en' ? `Cost to the merchant: ${cost} EGP` : `تكلفة المنتج على التاجر: ${cost} جنيه`) : '',
    storeName ? (locale === 'en' ? `Store: ${storeName}` : `المتجر: ${storeName}`) : '',
    locale === 'en'
      ? 'Answer as JSON only: {"description":"three short paragraphs","prices":[low,mid,high],"note":"one line why"}. Prices are EGP selling prices that leave a margin over the cost.'
      : 'رد بـ JSON فقط: {"description":"٣ فقرات قصيرة","prices":[أقل,وسط,أعلى],"note":"سطر واحد ليه"}. الأسعار بالجنيه أسعار بيع بتسيب هامش فوق التكلفة.',
    locale === 'ar' ? ARABIC : ''
  ].filter(Boolean);
  const answer = await generate(lines.join('\n'), { system: locale === 'en' ? '' : ARABIC, maxOutputTokens: 900 });
  const raw = String(answer.text || '');
  let parsed = null;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch (err) { parsed = null; }
  }
  const prices = parsed && Array.isArray(parsed.prices)
    ? parsed.prices.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0).slice(0, 3)
    : [];
  const description = parsed && parsed.description ? plain(String(parsed.description)) : plain(raw);
  return { text: description, description, prices, note: parsed && parsed.note ? plain(String(parsed.note)) : '', model: answer.model };
}

/** 5) The shipping desk's daily decision summary, from the desk's own numbers. */
async function shipDecisions({ figures = {}, company = '', locale = 'ar' }) {
  const lines = [
    locale === 'en' ? 'Write the shipping desk manager a short morning note on what needs a decision today.' : 'اكتب لمدير مكتب الشحن ملاحظة قصيرة عن اللي محتاج قرار النهاردة.',
    company ? (locale === 'en' ? `Company: ${company}` : `الشركة: ${company}`) : '',
    `${locale === 'en' ? 'Today\'s figures' : 'أرقام النهاردة'}: ${JSON.stringify(figures)}`,
    locale === 'en'
      ? 'Order it by what costs money if it waits: late parcels, returns waiting on a decision, then cash-on-delivery not yet collected. Name the number in each line. Never invent a figure that is not in the numbers.'
      : 'رتّبها باللي بيكلّف فلوس لو استنى: الشحنات المتأخرة، بعدها المرتجعات اللي مستنية قرار، بعدها التحصيل النقدي اللي لسه ما اتقبضش. اذكر الرقم في كل سطر. ما تخترعش أي رقم مش موجود في الأرقام.',
    locale === 'ar' ? ARABIC : ''
  ].filter(Boolean);
  const answer = await generate(lines.join('\n'), { system: locale === 'en' ? '' : ARABIC, maxOutputTokens: 700 });
  return { ...answer, text: plain(answer.text) };
}

/** 6) A ready reply to a merchant's enquiry, from his own statement. */
async function merchantReply({ message, merchant = '', facts = {}, locale = 'ar' }) {
  const lines = [
    locale === 'en' ? 'Draft a reply the shipping company can send to this merchant.' : 'اكتب رد شركة الشحن تقدر تبعته للتاجر ده.',
    merchant ? (locale === 'en' ? `Merchant: ${merchant}` : `التاجر: ${merchant}`) : '',
    locale === 'en' ? `His enquiry: ${message}` : `استفساره: ${message}`,
    `${locale === 'en' ? 'His account facts' : 'أرقام حسابه'}: ${JSON.stringify(facts)}`,
    locale === 'en'
      ? 'Answer with what the facts support, in two or three sentences, and say plainly when a fact is not available yet. Never promise money or a date the facts do not carry.'
      : 'رد باللي الأرقام بتدعمه، في سطرين أو تلاتة، وقول بصراحة لو فيه رقم لسه مش متاح. ما توعدش بفلوس أو ميعاد مش موجود في الأرقام.',
    locale === 'ar' ? ARABIC : ''
  ].filter(Boolean);
  const answer = await generate(lines.join('\n'), { system: locale === 'en' ? '' : ARABIC });
  return { ...answer, text: plain(answer.text) };
}

module.exports = { available, apiKeyPath: KEY_FILE, modelCandidates, resolveModel, generate, describeProduct, suggestReply, summarizeSales, describeAndPrice, shipDecisions, merchantReply, plain };
