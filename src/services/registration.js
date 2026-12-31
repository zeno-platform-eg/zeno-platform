'use strict';
/**
 * Public registration and the Founder review workflow (§4).
 *
 * A registration request is never a tenant. The tenant, its owner account, its
 * subscription and its branding are created in one transaction at the moment the
 * Founder approves. Passwords arrive already hashed and are never logged.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');
const settings = require('./settings');
const plans = require('./plans');
const subscriptions = require('./subscriptions');
const notifications = require('./notifications');
const tokens = require('./tokens');
const accessLinks = require('./accessLinks');
const config = require('../config');

function reference() {
  const year = new Date().getFullYear();
  const rand = security.randomToken(5).replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
  return `ZR-${year}-${rand}`;
}

// Arabic does not survive slugify(): every Arabic letter is dropped, so a company
// named in Arabic reached the platform with no address of its own and had to be
// given a random one. A name is read into latin here, at creation only; slugs
// already written are never touched. The reading is a letter mapping plus the
// long vowels و/ي and a short 'a' between two consonants, because a name that
// reads like the company's name is worth more than a bare consonant skeleton.
const ARABIC_LATIN = {
  'ا': 'a', 'أ': 'a', 'إ': 'i', 'آ': 'aa', 'ٱ': 'a',
  'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh',
  'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh',
  'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh',
  'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'ه': 'h', 'و': 'w', 'ي': 'y', 'ى': 'a', 'ة': 'a', 'ء': '',
  'ئ': 'e', 'ؤ': 'o'
};
const ARABIC_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
// A letter that carries a vowel sound: no short 'a' is written after it.
const VOWEL_LETTERS = new Set(['ا', 'أ', 'إ', 'آ', 'ٱ', 'ى', 'ة', 'ء']);
// Letters whose latin reading is two letters and ends in a consonant.
const DIGRAPHS = new Set(['ث', 'خ', 'ش', 'ذ', 'غ']);
const isConsonant = (ch) => !!ch && ARABIC_LATIN[ch] !== undefined && ARABIC_LATIN[ch] !== '' && !VOWEL_LETTERS.has(ch) && ch !== 'و' && ch !== 'ي';

function readWord(word) {
  let out = '';
  for (let i = 0; i < word.length; i += 1) {
    const ch = word[i];
    const next = word[i + 1] || '';
    if (ch === 'و' || ch === 'ي') {
      // Between two consonants it is a long vowel, not a consonant of its own.
      const long = i > 0 && isConsonant(next);
      out += ch === 'و' ? (long ? 'oo' : 'w') : (long ? 'ee' : 'y');
      continue;
    }
    const latin = ARABIC_LATIN[ch];
    if (latin === undefined) {
      out += ch; // latin letters, digits and anything else pass straight through
      continue;
    }
    out += latin;
    // A short 'a' between two consonants so the name reads: «متجر» is not mtjr. A
    // digraph already ends in a consonant of its own (kh, sh, th, dh, gh), so it
    // takes no vowel after it («مخبز» is makhbaz, not makhabaz), unless it opens
    // the word, where the vowel is what makes it readable: «شركة» is sharaka.
    if (isConsonant(ch) && isConsonant(next) && !(DIGRAPHS.has(ch) && i > 0)) out += 'a';
  }
  return out;
}

/** An Arabic company name, read into latin. Latin input comes back unchanged. */
function transliterate(value) {
  return String(value || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // التشكيل والتطويل
    .replace(/[٠-٩]/g, (digit) => ARABIC_DIGITS[digit] || digit)
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      // «ال» is read as the article, so «النور» is al-noor and not alnwr.
      if (word.length > 2 && word.startsWith('ال')) return `al${readWord(word.slice(2))}`;
      return readWord(word);
    })
    .join(' ')
    // Three vowels in a row are a reading artefact, not a name.
    .replace(/([aeiou])\1{2,}/g, '$1$1');
}

// Names the platform itself answers on. A tenant whose address was one of these
// would sit on top of a page that already exists.
const RESERVED_SLUGS = new Set([
  'app', 'control', 'api', 's', 'assets', 'login', 'logout', 'register', 'set-password',
  'pricing', 'health', 'static', 'public', 'admin', 'support', 'terms', 'privacy', 'help',
  'docs', 'blog', 'status', 'ship', 'store', 'seller', 'business', 'uploads'
]);

/**
 * The link name the Founder typed, or the one derived from the store name.
 *
 * He types it himself on the approval screen and it wins when he fills it; empty
 * falls back to the derived address. Every refusal says what is wrong in the
 * words the screen uses, because the message is shown next to the field.
 */
function slugFor({ typed, storeName }) {
  const value = String(typed || '').trim().toLowerCase();
  if (!value) return uniqueSlug(storeName);
  if (value.length < 3 || value.length > 40) throw new Error('الرابط لازم يكون بين ٣ و٤٠ حرف');
  if (!/^[a-z0-9-]+$/.test(value)) throw new Error('الرابط بيقبل حروف إنجليزي صغيرة وأرقام وشرطة بس');
  if (/^-|-$/.test(value)) throw new Error('الرابط مينفعش يبدأ أو ينتهي بشرطة');
  if (RESERVED_SLUGS.has(value)) throw new Error('الاسم ده محجوز للنظام، اختار اسم تاني');
  if (db.get('SELECT 1 AS x FROM tenants WHERE slug = ?', [value])) throw new Error('الرابط ده مستخدم بالفعل، اختار غيره');
  return value;
}

function uniqueSlug(companyName) {
  let base = validate.slugify(transliterate(companyName)).slice(0, 40).replace(/-+$/, '');
  // Arabic company names slugify to nothing useful: fall back to a short token.
  if (base === 'tenant') base = `tenant-${security.randomToken(3).replace(/[^a-z0-9]/gi, '').slice(0, 4).toLowerCase()}`;
  let candidate = base;
  let i = 1;
  while (db.get('SELECT 1 AS x FROM tenants WHERE slug = ?', [candidate])) {
    i += 1;
    candidate = `${base}-${i}`;
  }
  return candidate;
}

function platformUserIds() {
  return db.all("SELECT id FROM users WHERE is_platform = 1 AND status = 'active'").map((r) => r.id);
}

/**
 * Create a registration request. Returns { ok, reference, requestId } or
 * { ok:false, errors }.
 */
async function submit(input, { req, locale = 'ar' } = {}) {
  const minLen = Number(settings.get('security.password_min_length', 10));
  const result = validate.validateRegistration(input, { minPasswordLength: minLen });
  const errors = { ...result.errors };

  if (result.data.password) {
    const pwProblems = security.passwordProblems(result.data.password, {
      email: result.data.email,
      name: result.data.fullName,
      minLength: minLen
    });
    if (pwProblems.length) errors.password = pwProblems[0];
  }

  if (result.data.emailNormalized) {
    // An existing account is not a reason to refuse a request: a person who
    // already has one asks for another system with the same email, and approval
    // attaches the new tenant to the account he holds. Only a second open
    // request on the same email is refused, because that is the same request
    // sent twice.
    const pending = db.get(
      "SELECT id FROM registration_requests WHERE email_normalized = ? AND status IN ('pending','info_requested')",
      [result.data.emailNormalized]
    );
    if (pending) errors.email = { ar: 'فيه طلب تسجيل قيد المراجعة بنفس البريد.', en: 'A registration request for this email is already under review.' };
  }

  if (Object.keys(errors).length) return { ok: false, errors, data: result.data };

  const passwordHash = await security.hashPassword(result.data.password);
  const id = security.randomId('reg');
  const ref = reference();
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO registration_requests (id, reference, full_name, company_name, email, email_normalized, phone, password_hash,
        business_activity, requested_system, country, city, business_description, terms_accepted_at, status, source_ip, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [
      id,
      ref,
      result.data.fullName,
      result.data.companyName,
      result.data.email,
      result.data.emailNormalized,
      result.data.phone,
      passwordHash,
      result.data.businessActivity,
      result.data.requestedSystem,
      result.data.country,
      result.data.city,
      result.data.businessDescription,
      now,
      req ? req.ip : null,
      now,
      now
    ]
  );

  audit.log(req, {
    action: 'registration.submitted',
    entityType: 'registration_request',
    entityId: id,
    meta: { reference: ref, system: result.data.requestedSystem, company: result.data.companyName }
  });

  notifications.notify({
    userId: null,
    tenantId: null,
    audience: 'platform',
    templateKey: 'registration.received',
    locale: 'ar',
    vars: { company: result.data.companyName }
  });
  for (const uid of platformUserIds()) {
    notifications.notify({
      userId: uid,
      audience: 'platform',
      templateKey: 'registration.received',
      locale: 'ar',
      vars: { company: result.data.companyName }
    });
  }

  // Nothing switches on by itself. A registration waits in طلبات التسجيل until
  // the Founder approves it, and he approves it from the review screen with the
  // store's own details.
  //
  // The two automatic switches below exist only so he can deliberately turn
  // automatic activation back on; they are off in the shipped data (migration
  // 047) and off in the baseline, so an untouched platform never creates an
  // approved tenant on its own. If he does turn one on, the approval is written
  // to the audit log as an automatic one, so it is never silent.
  const trialAuto = settings.get('trial.auto_activate', false) && settings.get('trial.enabled', true);
  // Approval now needs the client's own database, and a registration that has
  // just arrived has none: the link is made by a person, on the request, with
  // his own Supabase consent. An automatic switch therefore cannot approve
  // anybody by itself — the request waits for him, and the skip is written down
  // rather than swallowed.
  const automatic = trialAuto || settings.get('registration.auto_approve', false);
  const databaseBound = require('./tenantDb').registrationDatabase(id).ready;
  if (automatic && !databaseBound) {
    audit.log(req, {
      action: 'registration.auto_approve_skipped',
      entityType: 'registration_request',
      entityId: id,
      meta: { reference: ref, reason: 'database_not_linked' }
    });
    return { ok: true, reference: ref, requestId: id, autoApproved: false, autoSkipped: 'database_not_linked' };
  }
  if (automatic) {
    await approve({
      requestId: id,
      actor: null,
      req,
      options: trialAuto && !settings.get('registration.auto_approve', false) ? { trial: { mode: 'default' } } : {}
    });
    audit.log(req, {
      action: 'registration.auto_approved',
      entityType: 'registration_request',
      entityId: id,
      meta: { reference: ref, switch: trialAuto ? 'trial.auto_activate' : 'registration.auto_approve' }
    });
    return { ok: true, reference: ref, requestId: id, autoApproved: true, autoTrial: trialAuto };
  }

  return { ok: true, reference: ref, requestId: id, autoApproved: false };
}

function list({ status = 'all', q = '', from = '', to = '', system = '', page = 1, perPage = 20 } = {}) {
  const params = [];
  let where = 'WHERE 1=1';
  if (status && status !== 'all') {
    where += ' AND status = ?';
    params.push(status);
  }
  if (system) {
    where += ' AND requested_system = ?';
    params.push(system);
  }
  if (from) {
    where += ' AND created_at >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND created_at <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  if (q) {
    where += ' AND (company_name LIKE ? OR full_name LIKE ? OR email LIKE ? OR reference LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const total = db.get(`SELECT count(*) AS c FROM registration_requests ${where}`, params).c;
  const rows = db.all(
    `SELECT * FROM registration_requests ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function get(id) {
  return db.get(
    `SELECT r.*, t.slug AS tenant_slug, t.status AS tenant_status
       FROM registration_requests r LEFT JOIN tenants t ON t.id = r.tenant_id
      WHERE r.id = ?`,
    [id]
  );
}

function statusCounts() {
  const rows = db.all('SELECT status, count(*) AS c FROM registration_requests GROUP BY status');
  const out = { pending: 0, info_requested: 0, approved: 0, rejected: 0 };
  for (const row of rows) out[row.status] = row.c;
  return out;
}

function defaultBranding(tenantName) {
  return {
    displayName: tenantName,
    colorPrimary: '#0F2A47',
    colorSecondary: '#2563EB',
    colorAccent: '#3B82F6'
  };
}

/**
 * Approve a request and create the tenant.
 * options: { planCode, trial: { mode: 'default'|'none'|'custom', days }, note }
 */
/**
 * Undo a tenant that could not be put on the client's own database.
 *
 * Approval writes the account, the tenant, the membership, the branding and the
 * subscription first and puts him on his project second; when that second step
 * fails there must be nothing left that looks like an approved client, so every
 * row this approval made is removed and the request stays exactly as it was.
 */
function discardTenant({ tenantId, userId }) {
  const steps = [
    ['DELETE FROM tenant_databases WHERE tenant_id = ?', [tenantId]],
    ['DELETE FROM subscriptions WHERE tenant_id = ?', [tenantId]],
    ['DELETE FROM tenant_branding WHERE tenant_id = ?', [tenantId]],
    ['DELETE FROM tenant_members WHERE tenant_id = ?', [tenantId]],
    ['DELETE FROM tenants WHERE id = ?', [tenantId]],
    ['DELETE FROM users WHERE id = ?', [userId]]
  ];
  for (const [sql, params] of steps) {
    try {
      db.run(sql, params);
    } catch (err) {
      // A table this build does not have is not a reason to stop discarding.
    }
  }
}

async function approve({ requestId, actor = null, req = null, options = {} }) {
  const request = get(requestId);
  if (!request) throw new Error('Registration request not found');
  if (!['pending', 'info_requested'].includes(request.status)) throw new Error('Request is not awaiting review');

  // Where the client's data will live is not a preference, it is the condition:
  // he gets his own Supabase project, and the link is made on the request before
  // this point. A tenant is never created on the platform database by default.
  const databaseLink = require('./tenantDb').registrationDatabase(requestId);
  if (!databaseLink.ready) {
    throw new Error('مفيش قاعدة بيانات مربوطة بالعميل ده. اضغط «ربط Supabase» واختار مشروعه الأول');
  }

  const plan =
    (options.planCode ? plans.getByCode(options.planCode) : null) ||
    plans.defaultPlanForSystem(request.requested_system);
  if (!plan) throw new Error('No plan available for the requested system');

  // The system the Founder approves is the system whose address the customer is
  // handed, so the chosen system and the chosen plan have to agree.
  const system = accessLinks.family(options.system || request.requested_system || plan.system);
  if (!system) throw new Error('Choose the system this customer is buying');
  if (accessLinks.family(plan.system) !== system) throw new Error('The plan does not belong to the chosen system');

  // What the Founder decided on the approval screen. Anything he leaves out
  // falls back to what the customer wrote in the request.
  const storeName = validate.text(options.name, { max: 120 }) || request.company_name;
  const ownerEmail = String(options.ownerEmail || request.email || '').trim();
  const ownerEmailNormalized = ownerEmail.toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ownerEmailNormalized)) throw new Error('The owner email is not valid');
  const ownerName = validate.text(options.ownerName, { max: 120 }) || request.full_name;

  // A person who already has an account is not a second person. The request is
  // approved onto the account he holds: no second row in users, and his own
  // password is left exactly as it is — nothing here writes over it, and no
  // setup link is minted for him, because a setup link is a password change.
  const existingUser = db.get('SELECT id, is_platform, status FROM users WHERE email_normalized = ?', [ownerEmailNormalized]);
  const reusingAccount = Boolean(existingUser);

  // One account, one system of each kind. If this person already owns a tenant
  // of the system being approved, approving again would hand him a second
  // workspace of the same kind with no way to tell them apart, so the approval
  // stops and names the one he has. A different system is allowed: that is how a
  // customer adds a second system to the account he already holds.
  if (reusingAccount) {
    const owned = db.all(
      "SELECT t.id, t.name, t.slug, s.plan_id FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id WHERE t.owner_user_id = ? AND t.status <> 'closed'",
      [existingUser.id]
    );
    for (const row of owned) {
      const ownedPlan = row.plan_id ? plans.getById(row.plan_id) : null;
      const ownedSystem = ownedPlan ? accessLinks.family(ownedPlan.system) : '';
      if (ownedSystem && ownedSystem === accessLinks.family(system)) {
        const label = accessLinks.forSystem({ slug: row.slug, system: ownedSystem }).labelAr;
        throw new Error(
          `الحساب ده عنده ${label} بالفعل: «${row.name}» على /${row.slug}/app. مش بنعمل نظامين من نفس النوع على نفس الحساب — لو ده نظام مختلف، غيّر النظام المطلوب، أو استخدم حساب تاني للعميل.`
        );
      }
    }
  }

  const minLen = Number(settings.get('security.password_min_length', 10));
  let password = String(options.password || '');
  let generatedPassword = null;
  let passwordHash = null;
  if (!reusingAccount) {
    if (!password) {
      generatedPassword = security.generatePassword(14);
      password = generatedPassword;
    } else {
      const problems = security.passwordProblems(password, { email: ownerEmail, name: ownerName, minLength: minLen });
      if (problems.length) throw new Error(problems[0]);
    }
    passwordHash = await security.hashPassword(password);
  }

  // Only a file this platform stored: the logo field arrives from a form, and a
  // form field must never become an arbitrary address on the customer's page.
  const logoRaw = String(options.logoUrl || '').trim();
  const logoUrl = logoRaw && /^\/assets\/uploads\/[A-Za-z0-9._\/-]+$/.test(logoRaw) ? logoRaw : null;

  const billing = require('./billing');
  const trialSetting = options.trial || {};
  const trialEnabled = settings.get('trial.enabled', true);
  let mode = trialSetting.mode || (trialEnabled ? 'default' : 'none');
  if (mode === 'default' && !trialEnabled) mode = 'none';
  const trialDays = mode === 'custom' ? Number(trialSetting.days || 0) : Number(settings.get('trial.default_days', 7));
  if (mode === 'custom' && (!trialDays || trialDays <= 0)) throw new Error('Trial length must be a positive number of days');
  if (!['default', 'none', 'custom', 'active'].includes(mode)) throw new Error('Invalid trial mode');

  // Trial-abuse prevention: one trial per phone number and per email domain.
  let trialBlocked = null;
  if (mode !== 'none' && mode !== 'active') {
    const usage = billing.trialUsed({ phone: request.phone, email: request.email });
    if (usage.used) {
      if (actor) {
        // Founder override: allowed, but recorded as an override.
        trialBlocked = { overridden: true, reason: usage.reason };
      } else {
        mode = 'none';
        trialBlocked = { blocked: true, reason: usage.reason };
      }
    }
  }

  const now = new Date().toISOString();
  const tenantId = security.randomId('tnt');
  const userId = reusingAccount ? existingUser.id : security.randomId('usr');
  const slug = slugFor({ typed: options.slug, storeName });
  const access = accessLinks.forSystem({ slug, system });

  db.tx(() => {
    if (!reusingAccount) {
      db.run(
        `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, locale, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 'ar', ?, ?)`,
        [userId, ownerEmail, ownerEmailNormalized, request.phone, ownerName, passwordHash, now, now]
      );
    }
    db.run(
      `INSERT INTO tenants (id, slug, name, status, business_activity, business_description, country, city, owner_user_id, access_url, created_at, activated_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        slug,
        storeName,
        request.business_activity,
        request.business_description,
        request.country,
        request.city,
        userId,
        access.url,
        now,
        now,
        now
      ]
    );
    db.run(
      `INSERT INTO tenant_members (id, tenant_id, user_id, role_key, status, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', 'active', ?, ?)`,
      [security.randomId('mem'), tenantId, userId, now, now]
    );
    const branding = defaultBranding(storeName);
    db.run(
      `INSERT INTO tenant_branding (tenant_id, display_name, logo_url, color_primary, color_secondary, color_accent, contact_email, contact_phone, address, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        branding.displayName,
        logoUrl,
        branding.colorPrimary,
        branding.colorSecondary,
        branding.colorAccent,
        ownerEmail,
        validate.displayPhone(request.phone),
        request.city,
        now
      ]
    );
    subscriptions.createForTenant({
      tenantId,
      plan,
      mode: mode === 'none' ? 'none' : mode === 'active' ? 'active' : 'trial',
      trialDays,
      months: mode === 'active' ? Number(options.months || 1) : null,
      // What he actually took for the period. Empty means the plan's own price.
      priceAmount: options.amount === undefined || options.amount === null || String(options.amount).trim() === '' ? null : Math.max(0, Math.round(Number(options.amount))),
      actorId: actor ? actor.id : null
    });
    if (mode !== 'none' && mode !== 'active') {
      billing.recordTrialClaim({ tenantId, phone: request.phone, email: request.email, source: trialBlocked ? 'founder_override' : 'registration' });
    }
    // A store customer's address is a shop from the first minute: without a
    // store row the link he is handed answers 404 until he opens the settings.
    if (system === 'store' || system === 'business') {
      try {
        require('./store').ensureStore(tenantId);
      } catch (err) {
        // The account is still correct without it; the store row is created the
        // first time the merchant opens the store, as it always was.
      }
    }
  });

  // The project comes before the approval: if the client cannot be put on his own
  // database, he is not approved at all, and nothing half-made is left behind.
  const linked = await require('./tenantDb').attachForApproval({ registrationId: requestId, tenantId, actor, req });
  if (!linked.ok) {
    discardTenant({ tenantId, userId });
    audit.log(req, {
      action: 'registration.approve_refused',
      entityType: 'registration_request',
      entityId: requestId,
      outcome: 'denied',
      meta: { reason: linked.reason || 'database_not_linked' }
    });
    throw new Error(`مفيش عميل اتسجل: قاعدة بيانات العميل مربوطتش (${linked.reason || 'الربط فشل'}). الطلب زي ما هو.`);
  }

  db.run(
    `UPDATE registration_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ?, tenant_id = ?, review_note = ?, updated_at = ? WHERE id = ?`,
    [actor ? actor.id : null, now, tenantId, options.note || null, now, requestId]
  );
  // The client list stops matching on strings: the account and the tenant it
  // just made are written onto the person's client row, if he has one.
  try {
    require('./clients').linkApproved({ email: ownerEmail, phone: request.phone, userId, tenantId });
  } catch (err) {
    // the approval stands; a missing link is repaired the next time he registers
  }

  const setup = reusingAccount ? null : tokens.create(userId, 'account_setup', { ttlHours: 72, createdBy: actor ? actor.id : null });
  const setupUrl = setup ? `${config.publicBaseUrl}/set-password?token=${setup.token}` : null;

  notifications.notify({
    userId,
    tenantId,
    templateKey: 'registration.approved',
    locale: 'ar',
    vars: { company: storeName }
  });
  if (mode === 'trial') {
    notifications.notify({
      userId,
      tenantId,
      templateKey: 'trial.started',
      locale: 'ar',
      vars: {
        days: trialDays,
        plan: plan.name_ar,
        ends: new Date(Date.now() + trialDays * 86400_000).toISOString().slice(0, 10)
      }
    });
  }
  notifications.notify({
    userId,
    tenantId,
    templateKey: 'tenant.activated',
    locale: 'ar',
    vars: { company: storeName, url: access.url }
  });

  if (trialBlocked && trialBlocked.blocked) {
    notifications.notify({ userId, tenantId, templateKey: 'trial.blocked', locale: 'ar', vars: {} });
    audit.log(req, {
      action: 'trial.blocked_reuse',
      entityType: 'registration_request',
      entityId: requestId,
      tenantId,
      outcome: 'denied',
      meta: { reason: trialBlocked.reason }
    });
  }

  audit.log(req, {
    action: 'registration.approved',
    entityType: 'registration_request',
    entityId: requestId,
    tenantId,
    meta: { tenantId, userId, plan: plan.code, system, accessUrl: access.url, trial: mode === 'trial' ? trialDays : mode, trialOverride: trialBlocked && trialBlocked.overridden, existingAccount: reusingAccount }
  });

  return {
    tenantId,
    userId,
    slug,
    storeName,
    ownerEmail,
    system,
    accessUrl: access.url,
    accessPath: access.path,
    accessLabelAr: access.labelAr,
    accessLabelEn: access.labelEn,
    setupUrl,
    // True when the request was approved onto an account that already existed:
    // there is no new password and no setup link, and the person signs in with
    // the account he already has.
    existingAccount: reusingAccount,
    // Returned once, to the Founder: it is never stored in the clear.
    password: generatedPassword,
    plan: plan.code,
    trial: mode === 'trial' ? trialDays : null,
    months: mode === 'active' ? Number(options.months || 1) : null,
    trialBlocked: trialBlocked ? trialBlocked.reason : null
  };
}

function reject({ requestId, actor, req, note }) {
  const request = get(requestId);
  if (!request) throw new Error('Registration request not found');
  if (!['pending', 'info_requested'].includes(request.status)) throw new Error('Request is not awaiting review');
  const now = new Date().toISOString();
  db.run(
    "UPDATE registration_requests SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?",
    [note || null, actor.id, now, now, requestId]
  );
  audit.log(req, { action: 'registration.rejected', entityType: 'registration_request', entityId: requestId, meta: { note } });
  return true;
}

function requestInfo({ requestId, actor, req, note }) {
  const request = get(requestId);
  if (!request) throw new Error('Registration request not found');
  if (!['pending', 'info_requested'].includes(request.status)) throw new Error('Request is not awaiting review');
  const now = new Date().toISOString();
  db.run(
    "UPDATE registration_requests SET status = 'info_requested', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?",
    [note || null, actor.id, now, now, requestId]
  );
  audit.log(req, { action: 'registration.info_requested', entityType: 'registration_request', entityId: requestId, meta: { note } });
  return true;
}

/**
 * A signed-in client asks for a system from his own account page.
 *
 * It is a registration request like any other - it waits in the registrations
 * queue for the owner and nothing is created or approved here - but it is not
 * a new person: the request carries the details of the account that asked.
 */
function requestSystemForUser({ user, system = '', plan = '', link = '', note = '' } = {}) {
  if (!user || !user.id) return { ok: false, reason: 'no_user' };
  const row = db.get('SELECT id, email, email_normalized, phone, full_name, password_hash FROM users WHERE id = ?', [user.id]);
  if (!row) return { ok: false, reason: 'no_user' };
  const systemKey = String(system || '').trim();
  if (!systemKey) return { ok: false, reason: 'no_system' };
  const emailNorm = String(row.email_normalized || row.email || '').toLowerCase();
  const pending = db.get(
    "SELECT reference FROM registration_requests WHERE email_normalized = ? AND status IN ('pending','info_requested') ORDER BY created_at DESC LIMIT 1",
    [emailNorm]
  );
  if (pending) return { ok: false, reason: 'pending', reference: pending.reference };
  const id = security.randomId('reg');
  const ref = reference();
  const now = new Date().toISOString();
  const description = [
    plan ? 'الباقة المطلوبة: ' + plan : '',
    link ? 'لينك نظام عند العميل: ' + link : '',
    note ? String(note).slice(0, 500) : '',
    'الطلب اتبعت من حساب عميل قائم.'
  ].filter(Boolean).join(' · ');
  db.run(
    `INSERT INTO registration_requests (id, reference, full_name, company_name, email, email_normalized, phone, password_hash,
        business_activity, requested_system, country, city, business_description, terms_accepted_at, status, source_ip, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [
      id, ref, row.full_name || '', row.full_name || '', row.email || '', emailNorm, row.phone || '', row.password_hash || '',
      systemKey, systemKey, '', '', description, now, null, now, now
    ]
  );
  return { ok: true, reference: ref, requestId: id };
}

module.exports = {
  RESERVED_SLUGS,
  slugFor, submit, list, get, approve, reject, requestInfo, statusCounts, uniqueSlug, requestSystemForUser, transliterate };
