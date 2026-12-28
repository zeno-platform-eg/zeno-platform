'use strict';
/**
 * Bilingual UI strings. Arabic is the default and the layout is RTL; English is
 * a full second language (LTR). Business data (tenant names, notes) is never
 * translated.
 */

const DICT = {
  'app.name': { ar: 'ZENO', en: 'ZENO' },
  'app.tagline': { ar: 'POWER YOUR BUSINESS.', en: 'POWER YOUR BUSINESS.' },
  'nav.register': { ar: 'اطلب حساب', en: 'Request access' },
  'nav.login': { ar: 'دخول', en: 'Sign in' },
  'nav.control': { ar: 'ZENO Control', en: 'ZENO Control' },
  'nav.dashboard': { ar: 'لوحة التحكم', en: 'Dashboard' },
  'nav.registrations': { ar: 'طلبات التسجيل', en: 'Registration requests' },
  'nav.tenants': { ar: 'العملاء', en: 'Tenants' },
  'nav.plans': { ar: 'الباقات والأسعار', en: 'Plans & pricing' },
  'nav.billing': { ar: 'الفواتير والمدفوعات', en: 'Invoices & payments' },
  'nav.store': { ar: 'المتجر', en: 'Store' },
  'nav.settings': { ar: 'إعدادات المنصة', en: 'Platform settings' },
  'nav.audit': { ar: 'سجل النشاط', en: 'Audit log' },
  // His own page wears his own words, in English, on both locales.
  'nav.profile': { ar: 'Founder Profile', en: 'Founder Profile' },
  'nav.shipping': { ar: 'الشحن', en: 'Shipping' },
  'nav.home': { ar: 'الرئيسية', en: 'Home' },
  'nav.pos': { ar: 'الكاشير', en: 'Counter' },
  'nav.orders': { ar: 'الطلبات', en: 'Orders' },
  'nav.products': { ar: 'المنتجات', en: 'Products' },
  'nav.categories': { ar: 'التصنيفات', en: 'Categories' },
  'nav.inventory': { ar: 'المخزون', en: 'Inventory' },
  'nav.shipping2': { ar: 'الشحن والتوصيل', en: 'Shipping & delivery' },
  'nav.customers': { ar: 'العملاء', en: 'Customers' },
  'nav.coupons': { ar: 'العروض والكوبونات', en: 'Offers & coupons' },
  'nav.invoices': { ar: 'الفواتير والمدفوعات', en: 'Invoices & payments' },
  'nav.wallet': { ar: 'المحفظة المالية', en: 'Wallet' },
  'nav.reports': { ar: 'التقارير والتحليلات', en: 'Reports & analytics' },
  'nav.staff': { ar: 'الموظفون والصلاحيات', en: 'Staff & permissions' },
  'nav.returns': { ar: 'المرتجعات والاستبدال', en: 'Returns & exchanges' },
  'nav.storeSettings': { ar: 'إعدادات المتجر', en: 'Store settings' },
  'nav.activity': { ar: 'سجل النشاطات', en: 'Activity log' },
  'nav.groupAccount': { ar: 'الحساب', en: 'Account' },

  'nav.company': { ar: 'هوية الشركة', en: 'Company identity' },
  'nav.users': { ar: 'المستخدمون', en: 'Users' },
  'nav.subscription': { ar: 'الاشتراك', en: 'Subscription' },
  'nav.notifications': { ar: 'التنبيهات', en: 'Notifications' },
  'nav.logout': { ar: 'خروج', en: 'Sign out' },
  'nav.workspace': { ar: 'مساحة العمل', en: 'Workspace' },
  'btn.save': { ar: 'حفظ', en: 'Save' },
  'btn.cancel': { ar: 'إلغاء', en: 'Cancel' },
  'btn.approve': { ar: 'موافقة وإنشاء حساب', en: 'Approve & create tenant' },
  'btn.reject': { ar: 'رفض', en: 'Reject' },
  'btn.request_info': { ar: 'طلب معلومات', en: 'Request information' },
  'btn.view': { ar: 'عرض', en: 'View' },
  'btn.search': { ar: 'بحث', en: 'Search' },
  'btn.back': { ar: 'رجوع', en: 'Back' },
  'btn.suspend': { ar: 'إيقاف', en: 'Suspend' },
  'btn.activate': { ar: 'تفعيل', en: 'Activate' },
  'btn.extend': { ar: 'تمديد التجربة', en: 'Extend trial' },
  'label.email': { ar: 'البريد الإلكتروني', en: 'Email' },
  'label.password': { ar: 'كلمة المرور', en: 'Password' },
  'label.password_confirm': { ar: 'تأكيد كلمة المرور', en: 'Confirm password' },
  'label.phone': { ar: 'رقم الموبايل', en: 'Mobile number' },
  'label.full_name': { ar: 'الاسم الكامل', en: 'Full name' },
  'label.company_name': { ar: 'اسم الشركة', en: 'Company name' },
  'label.business_activity': { ar: 'نشاط الشركة', en: 'Business activity' },
  'label.requested_system': { ar: 'النظام المطلوب', en: 'System needed' },
  'label.country': { ar: 'الدولة', en: 'Country' },
  'label.city': { ar: 'المدينة', en: 'City' },
  'label.business_description': { ar: 'وصف النشاط', en: 'Business description' },
  'label.status': { ar: 'الحالة', en: 'Status' },
  'label.created': { ar: 'تاريخ الطلب', en: 'Requested' },
  'label.plan': { ar: 'الباقة', en: 'Plan' },
  'label.trial': { ar: 'التجربة المجانية', en: 'Free trial' },
  'label.role': { ar: 'الدور', en: 'Role' },
  'label.language': { ar: 'اللغة', en: 'Language' },
  'label.note': { ar: 'ملاحظة', en: 'Note' },
  'label.trial_days': { ar: 'مدة التجربة (أيام)', en: 'Trial length (days)' },
  'label.color_primary': { ar: 'اللون الأساسي', en: 'Primary colour' },
  'label.color_secondary': { ar: 'اللون الثانوي', en: 'Secondary colour' },
  'label.color_accent': { ar: 'لون التمييز', en: 'Accent colour' },
  'label.logo_url': { ar: 'رابط الشعار', en: 'Logo URL' },
  'label.display_name': { ar: 'الاسم الظاهر', en: 'Display name' },
  'label.contact_email': { ar: 'بريد التواصل', en: 'Contact email' },
  'label.contact_phone': { ar: 'تليفون التواصل', en: 'Contact phone' },
  'label.address': { ar: 'العنوان', en: 'Address' },
  'label.invoice_header': { ar: 'ترويسة الفاتورة', en: 'Invoice header' },
  'status.pending': { ar: 'قيد المراجعة', en: 'Pending review' },
  'status.info_requested': { ar: 'محتاج معلومات', en: 'Info requested' },
  'status.approved': { ar: 'تمت الموافقة', en: 'Approved' },
  'status.rejected': { ar: 'مرفوض', en: 'Rejected' },
  'status.active': { ar: 'نشط', en: 'Active' },
  'status.trial': { ar: 'تجربة', en: 'Trial' },
  'status.suspended': { ar: 'موقوف', en: 'Suspended' },
  'status.expired': { ar: 'منتهي', en: 'Expired' },
  'status.cancelled': { ar: 'ملغي', en: 'Cancelled' },
  'status.past_due': { ar: 'متأخر السداد', en: 'Past due' },
  'status.closed': { ar: 'مغلق', en: 'Closed' },
  'status.none': { ar: 'بدون تجربة', en: 'No trial' },
  'empty.registrations': { ar: 'مفيش طلبات تسجيل لحد الآن.', en: 'No registration requests yet.' },
  'empty.tenants': { ar: 'مفيش عملاء لحد الآن.', en: 'No tenants yet.' },
  'empty.audit': { ar: 'مفيش نشاط مسجل.', en: 'No activity recorded.' },
  'empty.notifications': { ar: 'مفيش تنبيهات.', en: 'No notifications.' },
  'flash.saved': { ar: 'تم الحفظ.', en: 'Saved.' },
  'flash.approved': { ar: 'تمت الموافقة وإنشاء الحساب.', en: 'Approved and tenant created.' },
  'flash.rejected': { ar: 'تم رفض الطلب.', en: 'Request rejected.' },
  'flash.info_requested': { ar: 'تم إرسال طلب المعلومات.', en: 'Information requested.' },
  'flash.trial_extended': { ar: 'تم تمديد التجربة.', en: 'Trial extended.' },
  'flash.status_changed': { ar: 'تم تحديث حالة الحساب.', en: 'Account status updated.' },
  'flash.module_suspended': { ar: 'تم إيقاف النظام لهذا التاجر.', en: 'The system is stopped for this merchant.' },
  'flash.module_activated': { ar: 'تم تشغيل النظام لهذا التاجر.', en: 'The system is running for this merchant.' }
};

function t(locale, key, vars) {
  const entry = DICT[key];
  let value = entry ? entry[locale] || entry.ar : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) value = value.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  }
  return value;
}

/** Inline bilingual helper: bi(locale, 'عربي', 'English'). */
function bi(locale, ar, en) {
  return locale === 'en' ? en : ar;
}

const SYSTEM_LABELS = {
  store: { ar: 'ZENO Store — متجر إلكتروني', en: 'ZENO Store — e-commerce' },
  seller: { ar: 'ZENO Seller — بيع ومخازن', en: 'ZENO Seller — sales & inventory' },
  ship: { ar: 'ZENO Ship — إدارة شحن', en: 'ZENO Ship — shipping' },
  business: { ar: 'ZENO Business — متجر + بيع', en: 'ZENO Business — store + seller' },
  business_pro: { ar: 'ZENO Business Pro', en: 'ZENO Business Pro' },
  enterprise: { ar: 'ZENO Enterprise', en: 'ZENO Enterprise' }
};

function systemLabel(locale, key) {
  const entry = SYSTEM_LABELS[key];
  return entry ? entry[locale] || entry.ar : key;
}

const MODULE_WORDS = {
  store: { ar: 'متجر', en: 'Store' },
  seller: { ar: 'بيع', en: 'Seller' },
  ship: { ar: 'شحن', en: 'Ship' }
};

/**
 * The systems line under the workspace name, built from the modules the tenant
 * actually holds. A Seller-only account never reads "store + seller".
 */
function modulesLabel(locale, modules) {
  const held = Array.isArray(modules) ? modules : [];
  const words = ['store', 'seller', 'ship'].filter((key) => held.includes(key)).map((key) => MODULE_WORDS[key][locale] || MODULE_WORDS[key].ar);
  if (!words.length) return '';
  const joined = words.join(' + ');
  return locale === 'en' ? `ZENO ${joined}` : `ZENO ${joined}`;
}

module.exports = { t, bi, systemLabel, modulesLabel, DICT, SYSTEM_LABELS };
