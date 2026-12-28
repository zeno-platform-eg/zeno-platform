'use strict';
/**
 * Input validation. Every value that reaches the database passes through here.
 * Errors are bilingual {ar, en} so the UI can show them in the user's language.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
const EG_PHONE_RE = /^(?:\+20|0020|0)?1[0125]\d{8}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function isEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value.trim());
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

/** Canonical Egyptian mobile number: +201XXXXXXXXX. Returns null if invalid. */
function normalizeEgyptPhone(value) {
  const digits = String(value || '').replace(/[\s\-()]/g, '');
  if (!EG_PHONE_RE.test(digits)) return null;
  const national = digits.replace(/^(?:\+20|0020|0)/, '');
  return `+20${national}`;
}

function isValidEgyptPhone(value) {
  return normalizeEgyptPhone(value) !== null;
}

function displayPhone(value) {
  const canonical = normalizeEgyptPhone(value);
  if (!canonical) return String(value || '');
  return `0${canonical.slice(3)}`;
}

function text(value, { min = 0, max = 200 } = {}) {
  const str = String(value === undefined || value === null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();
  if (str.length < min) return null;
  if (str.length > max) return str.slice(0, max);
  return str;
}

function hexColor(value) {
  return typeof value === 'string' && HEX_RE.test(value) ? value.toLowerCase() : null;
}

function slugify(value) {
  const base = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/[\u0600-\u06FF]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return base || 'tenant';
}

function url(value) {
  if (!value) return null;
  try {
    const parsed = new URL(String(value));
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return parsed.toString();
  } catch (_) {
    return null;
  }
}

const SYSTEMS = ['store', 'seller', 'ship', 'business', 'business_pro', 'enterprise'];

/**
 * Registration validation. Returns { valid, errors } where errors maps a field
 * name to a bilingual message.
 */
function validateRegistration(input, { minPasswordLength = 10 } = {}) {
  const errors = {};
  const data = {};

  data.fullName = text(input.full_name, { min: 3, max: 120 });
  if (!data.fullName) errors.full_name = { ar: 'الاسم الكامل مطلوب (٣ أحرف على الأقل)', en: 'Full name is required (min 3 characters)' };

  data.companyName = text(input.company_name, { min: 2, max: 120 });
  if (!data.companyName) errors.company_name = { ar: 'اسم الشركة مطلوب', en: 'Company name is required' };

  if (!isEmail(input.email)) {
    errors.email = { ar: 'البريد الإلكتروني غير صحيح', en: 'Enter a valid email address' };
  } else {
    data.email = String(input.email).trim();
    data.emailNormalized = normalizeEmail(input.email);
  }

  const phone = normalizeEgyptPhone(input.phone);
  if (!phone) {
    errors.phone = { ar: 'رقم موبايل مصري غير صحيح (مثال: 01012345678)', en: 'Enter a valid Egyptian mobile number (e.g. 01012345678)' };
  } else {
    data.phone = phone;
  }

  data.password = String(input.password || '');
  data.passwordConfirm = String(input.password_confirm || '');
  if (!data.password) {
    errors.password = { ar: 'كلمة المرور مطلوبة', en: 'Password is required' };
  } else if (data.password !== data.passwordConfirm) {
    errors.password_confirm = { ar: 'كلمتا المرور غير متطابقتين', en: 'Passwords do not match' };
  }

  data.businessActivity = text(input.business_activity, { min: 2, max: 120 });
  if (!data.businessActivity) errors.business_activity = { ar: 'نشاط الشركة مطلوب', en: 'Business activity is required' };

  data.requestedSystem = String(input.requested_system || '').trim();
  if (!SYSTEMS.includes(data.requestedSystem)) {
    errors.requested_system = { ar: 'اختر النظام المطلوب', en: 'Choose the system you need' };
  }

  data.country = text(input.country, { min: 2, max: 80 }) || 'مصر';
  data.city = text(input.city, { min: 2, max: 80 });
  if (!data.city) errors.city = { ar: 'المدينة مطلوبة', en: 'City is required' };

  data.businessDescription = text(input.business_description, { min: 0, max: 2000 });

  const terms = input.terms === true || input.terms === 'on' || input.terms === 'true' || input.terms === '1';
  if (!terms) errors.terms = { ar: 'لازم توافق على الشروط وسياسة الخصوصية', en: 'You must accept the terms and privacy policy' };

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data,
    termsAccepted: terms
  };
}

module.exports = {
  isEmail,
  normalizeEmail,
  normalizeEgyptPhone,
  isValidEgyptPhone,
  displayPhone,
  text,
  hexColor,
  slugify,
  url,
  validateRegistration,
  SYSTEMS
};
