# من أين تنتمي كل جدولة: قاعدة المنصة أم قاعدة التاجر

الحد اللي رسمه صاحب النظام: مشروع Supabase بتاعه هو **قاعدة المنصة** — الأنظمة المسجّلة،
الطلبات الجديدة، الاشتراكات، والفلوس. مش بيانات تجارة التجار. لما تاجر يتوافق عليه،
بتتعمل له قاعدة لوحده وتتربط بحسابه، وبياناته تبقى قائمة لوحدها.

## قاعدة المنصة — ٢٩ جدولة

`users`, `roles`, `permissions`, `role_permissions`, `saved_filters`, `one_time_tokens`,
`idempotency_keys`, `schema_migrations`, `tenants`, `tenant_members`, `tenant_branding`,
`tenant_modules`, `tenant_databases`, `subscriptions`, `subscription_events`, `plan_changes`,
`trial_claims`, `plans`, `plan_features`, `plan_includes`, `features`, `platform_invoices`,
`invoice_items`, `payments`, `registration_requests`, `support_access_grants`,
`platform_settings`, `notification_templates`, `sessions`

## قاعدة التاجر — ٤٠ جدولة

`products`, `product_images`, `product_variants`, `categories`, `reviews`, `orders`,
`order_items`, `order_status_history`, `order_returns`, `order_return_items`,
`store_customers`, `store_settings`, `coupons`, `carts`, `cart_items`, `warehouses`,
`inventory_levels`, `inventory_movements`, `shipments`, `shipment_events`,
`shipment_transitions`, `shipping_zones`, `carrier_connections`, `carrier_coverage`,
`carrier_logs`, `carrier_settlements`, `settlement_lines`, `carrier_webhooks`, `couriers`,
`delivery_attempts`, `pos_settings`, `pos_shifts`, `pos_sales`, `pos_cash_movements`,
`pos_holds`, `sales_returns`, `sales_return_items`, `ship_merchants`, `document_counters`,
`shipment_status_catalog`

## على الجهتين — ٢ جدولة

`audit_logs`, `notifications`: كل جهة بتكتب أحداثها هي. الشكل واحد، والصفوف ما بتتعداش.

## اللي بيمنع الفصل النظيف دلوقتي — بالصراحة

1. **المفاتيح الأجنبية بتاعة جداول التاجر بتشاور على `tenants(id)`.** في قاعدة التاجر
   مفيش جدول `tenants`، فإما قاعدة التاجر تحمل سطر واحد بيهويتها (وهو الأنضف)، أو
   المفاتيح دي تتشال. ١٤ جدولة من ٤٠ عندها المفتاح ده.
2. **`notifications` و`support_access_grants` بتشاور على `users(id)`** — والمستخدمون في
   المنصة. في قاعدة التاجر لازم يتحل: إما نحتفظ بمعرّف المستخدم كنص من غير مفتاح، أو
   نكرر الحد الأدنى من المستخدم في قاعدة التاجر.
3. **طبقة البيانات كلها بتقرأ من اتصال واحد.** ٢٨ خدمة و٧١ جدولة على قاعدة واحدة.
   الفصل الحقيقي معناه موجّه اتصالات: كل استعلام يخص تاجر يروح لقاعدته، وكل استعلام
   منصّي يفضل في قاعدة المنصة. ده أكبر بند في التكلفة، ومش تغيير في المخطط.

## القرارات اللي اتحسمت

1. **قاعدة التاجر بتحمل سطر هويتها.** جدول `tenant_identity` (المعرّف، الرابط، الاسم،
   تاريخ الإنشاء) بيتولد في أول خط أساس التاجر، و٣١ مفتاح أجنبي كان بيشاور على
   `tenants` بقى بيشاور عليه. المنصة تعرف التاجر، وقاعدته تعرف نفسها، ومن غير ما حد
   ينسخ تجارة التاني.
2. **المستخدمون في المنصة بس.** في قاعدة التاجر المستخدم معرّف نصي من غير مفتاح
   أجنبي ومن غير نسخة من الشخص.
3. **`sessions` في المنصة، وبتحمل معرّف المندوب كنص** من غير مفتاح على `couriers`،
   لأن المندوب ملك التاجر والجلسة ملك المنصة.

## الملفان

- `src/db/platform-baseline.sql` — ٥١ أمر، ٢٩ جدولة. كلها من جانب المنصة.
- `src/db/merchant-baseline.sql` — ٨٨ أمر، ٤٤ جدولة (٤٣ للتاجر + `tenant_identity`).

بيتولّدوا بـ `node scripts/build-baselines.js` من المخطط الحقيقي ومن التصنيف في
`src/db/table-scope.js`، فمستحيل يبعدوا عن الكود. الاتنين اتطبقوا فعليًا على مشروع
Postgres حقيقي في schema مؤقت: المنصة ٥١/٥١ أمر و٢٩/٢٩ جدولة مصنفة، والتاجر ٨٨/٨٨
و٤٣/٤٣، وصفر تسريب في الاتجاهين، وبعدها الـ schema المؤقت اتشال.

## حالة التنفيذ

- تصنيف الجداول: `src/db/table-scope.js`، ومحروس باختبار
  «every table belongs to one side, and no trading table sits on the platform side».
- خطا الأساس: خلصوا ومُثبتين (فوق).
- الموجّه (`src/db/router.js`): بيرد على «بيانات التاجر ده فين» — `shared` لحد ما
  المشروع يتوثّق، و`own` بعده. لسه مفيش استعلام بيروح على أساسه. مشروع Supabase
  بتاعه عليه دلوقتي المخطط الكامل، وجداول التاجر هتتشال منه بعد ما الفصل يبقى حقيقي
  ومُثبت، مش قبله.
