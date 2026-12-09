/**
 * Persian / Arabic text normalization
 * Unifies keyboard & encoding variants so search and keywords don't miss matches.
 */

const ARABIC_YE = /\u064A/g;          // ي
const PERSIAN_YE = '\u06CC';         // ی
const ARABIC_KAF = /\u0643/g;         // ك
const PERSIAN_KAF = '\u06A9';        // ک
const ARABIC_TEH_MARBUTA = /\u0629/g; // ة
const HEH = '\u0647';                // ه

// Alef variants → ا
const ALEF_VARIANTS = /[\u0622\u0623\u0625\u0671]/g; // آ أ إ ٱ
const ALEF = '\u0627';

// Waw / yeh with hamza simplified
const WAW_HAMZA = /\u0624/g; // ؤ → و
const YEH_HAMZA = /\u0626/g; // ئ → ی

// Tatweel (kashida)
const TATWEEL = /\u0640/g;

// Diacritics (tashkeel) + Quranic marks
const DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;

// Zero-width and bidi controls
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

// ZWNJ (نیم‌فاصله) — normalize to a single marker then optional strip for matching
const ZWNJ = /\u200C+/g;

// Arabic-Indic digits → Persian digits (or Latin — we use Persian)
const ARABIC_DIGITS = {
  '\u0660': '0', '\u0661': '1', '\u0662': '2', '\u0663': '3', '\u0664': '4',
  '\u0665': '5', '\u0666': '6', '\u0667': '7', '\u0668': '8', '\u0669': '9',
};
const PERSIAN_DIGITS = {
  '\u06F0': '0', '\u06F1': '1', '\u06F2': '2', '\u06F3': '3', '\u06F4': '4',
  '\u06F5': '5', '\u06F6': '6', '\u06F7': '7', '\u06F8': '8', '\u06F9': '9',
};

// Common Arabic letters sometimes mixed in
const ARABIC_HEH_DOACHASHMEE = /\u06BE/g; // ھ → ه

/**
 * Normalize a single string for comparison / indexing.
 * @param {string} input
 * @param {{stripZwnj?: boolean, digits?: 'latin'|'preserve'}} [opts]
 */
function normalizePersian(input, opts = {}) {
  if (input == null || input === '') return '';
  let s = String(input);

  // NFKC if available
  try { s = s.normalize('NFKC'); } catch (_) { /* ignore */ }

  s = s.replace(INVISIBLE, '');
  s = s.replace(DIACRITICS, '');
  s = s.replace(TATWEEL, '');

  s = s.replace(ARABIC_YE, PERSIAN_YE);
  s = s.replace(ARABIC_KAF, PERSIAN_KAF);
  s = s.replace(ARABIC_TEH_MARBUTA, HEH);
  s = s.replace(ARABIC_HEH_DOACHASHMEE, HEH);
  s = s.replace(ALEF_VARIANTS, ALEF);
  s = s.replace(WAW_HAMZA, '\u0648'); // و
  s = s.replace(YEH_HAMZA, PERSIAN_YE);

  // Digits → Latin for stable matching across keyboards
  s = s.replace(/[\u0660-\u0669]/g, (ch) => ARABIC_DIGITS[ch] || ch);
  s = s.replace(/[\u06F0-\u06F9]/g, (ch) => PERSIAN_DIGITS[ch] || ch);

  // ZWNJ: collapse; optionally remove for fuzzy match
  s = s.replace(ZWNJ, opts.stripZwnj === false ? '\u200C' : '');

  // Collapse whitespace (including NBSP)
  s = s.replace(/[\s\u00A0\u202F]+/g, ' ').trim();

  return s;
}

/**
 * Lowercase + Persian normalize — primary key for search/keywords.
 */
function normalizeKey(input) {
  return normalizePersian(input, { stripZwnj: true }).toLowerCase();
}

/**
 * Tokenize for keyword stats (Persian + Latin words).
 * Keeps tokens length >= 2.
 */
function tokenize(input) {
  const n = normalizeKey(input);
  if (!n) return [];
  // Letters (Unicode) and digits; split on punctuation/symbols
  return n
    .split(/[^\p{L}\p{N}\u200C]+/u)
    .map((t) => t.replace(/\u200C/g, ''))
    .filter((t) => t.length >= 2);
}

/** Very common Persian/English stopwords — excluded from keyword ranking */
const STOPWORDS = new Set([
  // Persian
  'و', 'در', 'به', 'از', 'که', 'این', 'را', 'با', 'برای', 'است', 'یک', 'آن',
  'ها', 'های', 'می', 'نمی', 'شد', 'شده', 'شود', 'بود', 'بودن', 'هم', 'تا',
  'یا', 'ولی', 'اما', 'اگر', 'رو', 'تو', 'من', 'ما', 'شما', 'او', 'ایشان',
  'چی', 'چه', 'چرا', 'کی', 'کجا', 'هر', 'همه', 'هیچ', 'دیگه', 'دیگر', 'باشه',
  'هست', 'نیست', 'کن', 'کنه', 'کرد', 'کردم', 'کردی', 'کردن', 'بکن', 'بشه',
  'میشه', 'نمیشه', 'داره', 'نداره', 'داشته', 'باید', 'شاید', 'فقط', 'خیلی',
  'کم', 'بعد', 'قبل', 'الان', 'امروز', 'فردا', 'دیروز', 'اینجا', 'آنجا',
  'وقتی', 'چون', 'پس', 'البته', 'مثلا', 'مثل', 'چیزی', 'چیز', 'کسی', 'کسانی',
  'روی', 'زیر', 'بالا', 'پایین', 'پیش', 'نزد', 'بین', 'بدون', 'درباره',
  'سلام', 'خداحافظ', 'مرسی', 'ممنون', 'لطفا', 'خواهش',
  // English
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'are', 'was', 'were',
  'from', 'have', 'has', 'had', 'not', 'but', 'all', 'can', 'will', 'just',
  'your', 'what', 'when', 'who', 'how', 'why', 'about', 'into', 'than',
]);

function isStopword(token) {
  return STOPWORDS.has(token) || /^\d+$/.test(token);
}

if (typeof window !== 'undefined') {
  window.TAA_Norm = { normalizePersian, normalizeKey, tokenize, isStopword, STOPWORDS };
}
