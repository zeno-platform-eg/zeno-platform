'use strict';
/**
 * Human labels for audit actions. The action column stores a machine key
 * (`store.order_status`); every screen shows the label instead, so no raw code
 * ever reaches an Arabic screen.
 */
const LABELS = {
  'auth.login': ['تسجيل دخول', 'Signed in'],
  'auth.logout': ['تسجيل خروج', 'Signed out'],
  'auth.login_failed': ['محاولة دخول فاشلة', 'Failed sign-in'],
  'registration.submitted': ['طلب تسجيل جديد', 'Registration submitted'],
  'registration.approved': ['قبول طلب تسجيل', 'Registration approved'],
  'registration.rejected': ['رفض طلب تسجيل', 'Registration rejected'],
  'tenant.branding_updated': ['تعديل هوية المتجر', 'Branding updated'],
  'tenant.suspended': ['إيقاف حساب', 'Account suspended'],
  'tenant.resumed': ['تشغيل حساب', 'Account resumed'],
  'store.identity_updated': ['تعديل بيانات المتجر', 'Store identity updated'],
  'store.settings_updated': ['تعديل إعدادات المتجر', 'Store settings updated'],
  'store.product_created': ['إضافة منتج', 'Product added'],
  'store.product_updated': ['تعديل منتج', 'Product updated'],
  'store.product_deleted': ['حذف منتج', 'Product deleted'],
  'store.category_created': ['إضافة قسم', 'Category added'],
  'store.order_status': ['تغيير حالة طلب', 'Order status changed'],
  'store.order_placed': ['طلب جديد', 'Order placed'],
  'store.coupon_created': ['إنشاء كود خصم', 'Coupon created'],
  'store.coupon_toggled': ['تشغيل/إيقاف كود خصم', 'Coupon toggled'],
  'store.domain_checked': ['فحص دومين', 'Domain checked'],
  'pos.sale': ['بيع من نقطة البيع', 'POS sale'],
  'pos.shift_opened': ['فتح وردية', 'Shift opened'],
  'pos.shift_closed': ['إغلاق وردية', 'Shift closed'],
  'pos.return': ['مرتجع', 'Return'],
  'shipping.carrier_saved': ['حفظ شركة شحن', 'Carrier saved'],
  'shipping.carrier_tested': ['اختبار اتصال شركة شحن', 'Carrier connection tested'],
  'shipping.zone_created': ['إضافة منطقة شحن', 'Shipping zone added'],
  'shipping.shipment_created': ['إنشاء شحنة', 'Shipment created'],
  'shipping.shipment_status': ['تحديث حالة شحنة', 'Shipment status changed'],
  'shipping.shipment_synced': ['مزامنة شحنة', 'Shipment synced'],
  'shipping.label_fetched': ['تنزيل بوليصة', 'Label downloaded'],
  'shipping.return_opened': ['فتح مرتجع شحن', 'Shipping return opened'],
  'shipping.attempt_recorded': ['تسجيل محاولة توصيل', 'Delivery attempt recorded'],
  'shipping.settlement_built': ['تجهيز تسوية', 'Settlement built'],
  'shipping.settlement_transferred': ['تحويل تسوية', 'Settlement transferred'],
  'carrier.coverage_imported': ['استيراد تغطية شركة شحن', 'Carrier coverage imported'],
  'payment.recorded': ['تسجيل دفعة', 'Payment recorded'],
  'invoice.created': ['إصدار فاتورة', 'Invoice created'],
  'plan.price_updated': ['تعديل سعر باقة', 'Plan price updated'],
  'settings.updated': ['تعديل إعدادات المنصة', 'Platform settings updated']
};

function actionLabel(locale, action) {
  const pair = LABELS[action];
  if (pair) return locale === 'en' ? pair[1] : pair[0];
  // Unknown key: make it readable rather than printing the dotted machine key.
  const tail = String(action || '').split('.').pop().replace(/_/g, ' ');
  return tail;
}

module.exports = { actionLabel };
