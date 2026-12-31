-- The company catalogue: the sectors ZENO serves, the services it sells, the
-- products it has built, and the problems it has actually looked at.
--
-- Everything here is either a fact about the platform that already exists (the
-- three systems that are live, and their plans) or the founder's own market
-- research from December 2026. Nothing is invented to fill a page: a problem is
-- recorded at the stage it reached and with the confidence its evidence earns,
-- and a product that is not built says so.

-- ── Sectors ───────────────────────────────────────────────────────────────
INSERT INTO company_sectors (id, slug, name_ar, name_en, summary_ar, summary_en, pain_points, sort_order, status)
SELECT * FROM (VALUES
  ('sec_sellers', 'online-sellers', 'البائعين أونلاين', 'Online sellers',
   'بائع بيطلع ١٠٠ لـ ١٠٠٠ طلب في الشهر، وشغله كله ماشي على الدفع عند الاستلام. المشكلة مش في البيع، في إثبات الفلوس.',
   'A seller shipping 100 to 1,000 orders a month, almost all of it cash on delivery. The problem is not selling, it is proving the money.',
   '["معرفة الطلب اللي اتحصّل واللي اترجع، طلب بطلب","مطابقة كشف شركة الشحن مع طلباته","استرداد فرق التحصيل بدون خناقة شهرية"]', 10, 'published'),
  ('sec_shipping', 'shipping-offices', 'مكاتب الشحن والتوصيل', 'Shipping and delivery offices',
   'مكتب بيدير مناديب وشحنات وتحصيل، وكل يوم بيقفل حساب مندوب وشركة.',
   'An office running agents, parcels and collection, closing an agent and a company account every day.',
   '["تسوية المندوب في آخر اليوم بالورقة","شحنات راجعة بدون سبب مسجل","أسعار الشحن بتتغير ومحدش عارف على أي أساس"]', 20, 'published'),
  ('sec_retail', 'retail-shops', 'المحلات والتجزئة', 'Retail shops',
   'محل أو سلسلة صغيرة بتبيع من الكاشير ومن المخزن، والرقم اللي في الدفتر مش نفس الرقم اللي على الرف.',
   'A shop or small chain selling from the counter and the stockroom, where the number in the book is not the number on the shelf.',
   '["مخزون مختلف بين الفرع والمخزن","فاتورة ضريبية ونقاط بيع مش متوصلين","تقفيلة وردية على الورق"]', 30, 'published'),
  ('sec_restaurants', 'restaurants-cafes', 'المطاعم والكافيهات', 'Restaurants and cafes',
   'مطعم بيستقبل طلبات من التليفون والواتساب والتطبيقات، وكل قناة بتحسب لوحدها.',
   'A restaurant taking orders from the phone, WhatsApp and the apps, with every channel counting on its own.',
   '["طلبات الواتساب بتتكتب مرتين وبتتنسى","تكلفة الطبق مش معروفة على الحقيقة","تقرير يوم واحد مش موجود"]', 40, 'published'),
  ('sec_clinics', 'clinics', 'العيادات والمراكز الطبية', 'Clinics and medical centres',
   'عيادة أو مركز بمواعيد وحضور وملف مريض، والمواعيد الغايبة بتضيع وقت الطبيب.',
   'A clinic or centre with appointments, attendance and a patient file, where no-shows waste the doctor hour.',
   '["مواعيد مؤكدة على التليفون وبتضيع","ملف المريض موزع بين الورق والموبايل","حساب الطبيب على الشهر بالتقدير"]', 50, 'published'),
  ('sec_salons', 'salons', 'الصالونات ومراكز التجميل', 'Salons and beauty centres',
   'صالون بمواعيد متكررة وفريق بياخد نسب، والحجز بيتم على الواتساب.',
   'A salon with repeating appointments and a team on commission, booked over WhatsApp.',
   '["حجز بالواتساب وميعادين على نفس الكرسي","نسب الفريق بتتحسب يدوياً","عميل مش بيرجع ومحدش عارف ليه"]', 60, 'published'),
  ('sec_education', 'schools-training', 'المدارس والمراكز التعليمية', 'Schools and training centres',
   'سنتر أو مركز تدريب بمجموعات ومدرسين واشتراكات شهرية.',
   'A centre or training provider with groups, teachers and monthly subscriptions.',
   '["اشتراكات شهرية وغياب مش مسجل","حصص ومدرسين متعارضين في الجدول","تقرير ولي الأمر بيتبعت بالواتساب"]', 70, 'published')
) AS v(id, slug, name_ar, name_en, summary_ar, summary_en, pain_points, sort_order, status)
WHERE NOT EXISTS (SELECT 1 FROM company_sectors);

-- ── Categories: the kinds of work ZENO sells ──────────────────────────────
INSERT INTO company_categories (id, slug, name_ar, name_en, summary_ar, summary_en, sort_order, status)
SELECT * FROM (VALUES
  ('cat_apps', 'applications', 'تطبيقات الموبايل', 'Applications',
   'تطبيق لعميلك أو لفريقك على أندرويد وiOS، بيقرأ ويكتب في نفس بيانات النظام.',
   'An app for your customer or your team on Android and iOS, reading and writing the same system data.', 10, 'published'),
  ('cat_platforms', 'platforms', 'المنصات', 'Platforms',
   'منصة بتشغّل عملية كاملة: أطراف متعددة، حسابات منفصلة، وتدفق شغل واحد من أوله لآخره.',
   'A platform that runs a whole operation: multiple parties, separate accounts, and one workflow from end to end.', 20, 'published'),
  ('cat_digital', 'digital-solutions', 'الحلول الرقمية', 'Digital solutions',
   'حل مبني على مقاس المشكلة، لما يكون اللي موجود مش كفاية.',
   'A solution built to the shape of the problem, when what exists is not enough.', 30, 'published'),
  ('cat_saas', 'saas-systems', 'أنظمة SaaS', 'SaaS systems',
   'نظام جاهز باشتراك شهري أو سنوي، بتستخدمه من غير ما تمتلك سيرفر ولا فريق تشغيل.',
   'A ready system on a monthly or annual subscription, used without owning a server or an operations team.', 40, 'published'),
  ('cat_erp', 'erp-systems', 'أنظمة ERP', 'ERP systems',
   'نظام إدارة الشركة من أول البيع لآخر القوائم: مخزون، فواتير، حسابات، تقارير.',
   'The company system from the first sale to the last statement: stock, invoices, accounts, reports.', 50, 'published'),
  ('cat_crm', 'crm-systems', 'أنظمة CRM', 'CRM systems',
   'متابعة العملاء المحتملين والاتصالات والعروض ومراحل البيع في مكان واحد.',
   'Leads, calls, quotes and sales stages followed in one place.', 60, 'published'),
  ('cat_websites', 'websites', 'المواقع ومنصات الويب', 'Websites and web platforms',
   'موقع أو منصة ويب بالعربي أولاً، بحساب عميل ولوحة إدارة وقاعدة بيانات بتخصك.',
   'A website or web platform, Arabic first, with a client account, an admin panel and a database of your own.', 70, 'published'),
  ('cat_ai', 'ai-tools', 'أدوات الذكاء الاصطناعي', 'AI tools',
   'أداة واحدة بتعمل شغلاً محدداً: تصنيف، تلخيص، أو اقتراح، بمخرجات يراجعها إنسان.',
   'One tool doing one defined job: classification, summarising or a suggestion, with output a person reviews.', 80, 'published')
) AS v(id, slug, name_ar, name_en, summary_ar, summary_en, sort_order, status)
WHERE NOT EXISTS (SELECT 1 FROM company_categories);

-- ── Services ──────────────────────────────────────────────────────────────
INSERT INTO company_services (id, slug, category_id, name_ar, name_en, summary_ar, summary_en, body_ar, body_en, deliverables, sort_order, status)
SELECT * FROM (VALUES
  ('srv_web', 'web-development', 'cat_websites', 'تطوير المواقع والمنصات', 'Web development',
   'موقع أو منصة ويب بالعربي أولاً، على بياناتك وليس على بياناتنا.',
   'A website or web platform, Arabic first, on your data rather than ours.',
   'نبني الموقع أو المنصة اللي بتشتغل كل يوم: صفحات عامة، حساب عميل، لوحة إدارة، وقاعدة بيانات بتخصك. الكود بيفضل في مستودع باسم شركتك.',
   'We build the site or platform that runs every day: public pages, a client account, an admin panel, and a database that is yours. The code stays in a repository in your company name.',
   '["موقع عام متجاوب بالعربي والإنجليزي","لوحة إدارة بصلاحيات","قاعدة بيانات ونسخ احتياطي","اختبارات آلية للتسليم"]', 10, 'published'),
  ('srv_mobile', 'mobile-apps', 'cat_apps', 'تطبيقات الموبايل', 'Mobile apps',
   'تطبيق لعميلك أو لفريقك، مربوط بنفس البيانات اللي على الويب.',
   'An app for your customer or your team, on the same data as the web.',
   'تطبيق واحد للعميل أو للمندوب، بيقرأ ويكتب في نفس قاعدة البيانات، مع إشعارات ووضع عمل ضعيف الشبكة.',
   'One app for your customer or your agent, reading and writing the same database, with notifications and an offline-tolerant mode.',
   '["تطبيق أندرويد وiOS من كود واحد","إشعارات وتنبيهات","ربط بنفس حساب الويب","تسليم نسخة تجريبية للتجربة"]', 20, 'published'),
  ('srv_admin', 'admin-systems', 'cat_erp', 'أنظمة الإدارة الداخلية', 'Internal management systems',
   'النظام اللي بيدير الشغل جوه الشركة: مخزون، فواتير، عملاء، تقارير.',
   'The system that runs the work inside the company: stock, invoices, customers, reports.',
   'بنبدأ من الورقة اللي بتتكتب كل يوم، ونحوّلها نظام واحد: صلاحيات لكل دور، سجل لكل حركة، وتقرير بيطلع في ثانية.',
   'We start from the sheet written every day and turn it into one system: a permission per role, a record for every action, and a report that takes a second.',
   '["أدوار وصلاحيات مفصلة","سجل تدقيق لكل حركة","تقارير وتصدير Excel","تدريب الفريق على النظام"]', 30, 'published'),
  ('srv_ai', 'ai-solutions', 'cat_ai', 'حلول الذكاء الاصطناعي', 'AI solutions',
   'مساعد بيقرأ بياناتك ويرد على فريقك، بمخرجات قابلة للمراجعة.',
   'An assistant that reads your data and answers your team, with reviewable output.',
   'بنستخدم الذكاء الاصطناعي في حاجة واحدة محددة: تصنيف، تلخيص، أو اقتراح. كل مخرج بيتعرض على إنسان قبل ما يتحفظ أو يتبعت، ومفيش إجراء مالي أو قانوني بيتنفذ من غير موافقة.',
   'We use AI for one specific job: classification, summarising, or a suggestion. Every output is shown to a person before it is saved or sent, and no financial or legal action runs without approval.',
   '["مساعد داخلي على بياناتك","تلخيص وتصنيف تلقائي","مراجعة بشرية قبل أي إجراء","توثيق لحدود النظام"]', 40, 'published'),
  ('srv_automation', 'automation-integrations', 'cat_digital', 'الأتمتة والتكاملات', 'Automation and integrations',
   'ربط الأنظمة اللي عندك ببعض، وإلغاء النسخ اليدوي بينها.',
   'Connecting the systems you already have, and ending the manual copying between them.',
   'بنربط المتجر بالكاشير بالمخزن بشركة الشحن، وبنحوّل الخطوات المتكررة لأتمتة مكتوبة ومسجلة، بشرط إن كل تكامل مع مزود خارجي يكون بمفاتيح معتمدة من صاحبها.',
   'We connect the store to the counter to the stockroom to the carrier, and turn repeated steps into documented automation, provided every third-party integration uses keys its owner has approved.',
   '["خريطة تكامل مكتوبة","ربط بمفاتيح معتمدة","تنبيه عند فشل أي تكامل","سجل لكل عملية أتمتة"]', 50, 'published'),
  ('srv_consulting', 'tech-consulting', 'cat_digital', 'الاستشارات التقنية', 'Technical consulting',
   'قرار تقني واحد بتحتاجه: نبني ولا نشتري، ومين ينفذ، وبكام.',
   'One technical decision you need made: build or buy, who delivers, and at what cost.',
   'جلسة واحدة أو مراجعة كاملة: بنقرأ اللي موجود، ونقول رأينا بصراحة في اللي يستاهل يستمر واللي يتشال، ومكتوب في تقرير.',
   'One session or a full review: we read what exists and say plainly what should stay and what should go, in a written report.',
   '["تقرير مراجعة مكتوب","تقدير تكلفة ووقت","خطة تنفيذ مرتبة","مراجعة عرض المورد"]', 60, 'published')
) AS v(id, slug, category_id, name_ar, name_en, summary_ar, summary_en, body_ar, body_en, deliverables, sort_order, status)
WHERE NOT EXISTS (SELECT 1 FROM company_services);

-- ── Products ──────────────────────────────────────────────────────────────
-- The three live products are the systems this repository already runs. Their
-- status is `live` because they are deployed and tested, not because a page says
-- so; the fourth is a proposal and is marked `planned` with no buy button.
INSERT INTO company_products (id, slug, category_id, name_ar, name_en, tagline_ar, tagline_en, problem_ar, problem_en, summary_ar, summary_en, features, status, plan_code, href, sort_order)
SELECT * FROM (VALUES
  ('prd_store', 'zeno-store', 'cat_saas', 'ZENO Store', 'ZENO Store',
   'متجر إلكتروني بهويتك', 'An online store in your own identity',
   'البائع بيدفع شهرياً لمنصة بتعرض اسم المنصة على متجره، وبيانات عملائه بتتحفظ عندها.',
   'A seller pays monthly to a platform that puts its own name on his shop, and his customers data is kept by that platform.',
   'متجر كامل بهوية العميل: شعاره وألوانه على المتجر وعلى صفحة المنتج، وطلبات وعملاء وسلة ودفع عند الاستلام.',
   'A complete store in the client identity: his logo and colours on the shop and the product page, with orders, customers, a cart and cash on delivery.',
   '["هوية المتجر من لوحة العميل","منتجات بصور ومتغيرات ومخزون","طلبات وسلة ودفع عند الاستلام","تقارير مبيعات"]', 'live', 'store_starter', '/pricing', 10),
  ('prd_seller', 'zeno-seller', 'cat_erp', 'ZENO Seller', 'ZENO Seller',
   'بيع وكاشير ومخزون وفواتير', 'Sales, counter, stock and invoices',
   'المحل بيكتب البيع في دفتر، والمخزون في ملف، والفاتورة في برنامج تالت.',
   'The shop writes the sale in a book, the stock in a file, and the invoice in a third program.',
   'نظام إدارة شركة: بيع ونقاط بيع وورديات ومخازن ومخزون بحركات وفواتير ومرتجعات ودفتر حسابات مزدوج.',
   'A company management system: sales, counter, shifts, warehouses, a stock ledger, invoices, returns and a double-entry book.',
   '["كاشير وورديات وتقفيلة","مخزون بحركات ومرتجعات","فواتير وطباعة","دفتر حسابات مزدوج"]', 'live', 'seller_starter', '/pricing', 20),
  ('prd_ship', 'zeno-ship', 'cat_platforms', 'ZENO Ship', 'ZENO Ship',
   'شحنات ومناديب وتحصيل وتسويات', 'Parcels, agents, collection and settlement',
   'شركة الشحن بتعرف إيه اللي اتحصّل من كشف ورقي، والفرق بيضيع.',
   'The shipping company learns what was collected from a paper statement, and the difference is lost.',
   'إدارة شحنات كاملة: استلام، بوليصة، مناديب، محاولات توصيل، دفع عند الاستلام، وتسويات مع التاجر وشركة الشحن.',
   'Full parcel management: intake, waybill, agents, delivery attempts, cash on delivery, and settlements with the merchant and the carrier.',
   '["بوليصة وباركود وطباعة","مناديب ومحاولات توصيل","تحصيل دفع عند الاستلام","تسويات وكشف حساب"]', 'live', 'ship_starter', '/pricing', 30),
  ('prd_cod', 'cod-reconciliation', 'cat_digital', 'فلوسي', 'Filosi',
   'مطابقة تحصيل الدفع عند الاستلام', 'Cash-on-delivery reconciliation',
   'التاجر مش قادر يثبت طلب بطلب إيه اللي اتحصّل، وإيه اللي اتخصم، وإيه اللي ماوصلوش.',
   'The seller cannot prove, order by order, what was collected, what was deducted, and what never arrived.',
   'منتج مقترح من بحث السوق: يقرأ كشف شركة الشحن ويطابقه بطلبات التاجر، ويطلع الفرق في تقرير واحد قابل للاعتراض.',
   'A product proposed by the market research: it reads the carrier statement, matches it to the seller orders, and produces one statement of the difference.',
   '["قراءة كشوف شركات الشحن","مطابقة طلب بطلب","تقرير فرق قابل للاعتراض","متابعة الاسترداد"]', 'planned', NULL, '/consultation?product=cod-reconciliation', 40)
) AS v(id, slug, category_id, name_ar, name_en, tagline_ar, tagline_en, problem_ar, problem_en, summary_ar, summary_en, features, status, plan_code, href, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM company_products);

-- ── Problems ──────────────────────────────────────────────────────────────
-- Two of these carry `evidence`: the December 2026 pass over eleven Egyptian
-- verticals, which found four to eight local Arabic vendors in every one and no
-- empty category. None of them is marked `verified`: that word is kept for a
-- problem confirmed in interviews, and no interviews are recorded yet.
INSERT INTO company_problems (id, slug, sector_id, title_ar, title_en, description_ar, description_en, stage, confidence, evidence_ar, evidence_en, solution_ar, solution_en, last_verified_at, priority)
SELECT * FROM (VALUES
  ('prb_cod', 'cod-not-provable', 'sec_sellers',
   'التحصيل مش قابل للإثبات طلب بطلب', 'Collection cannot be proven order by order',
   'التاجر بيسلّم ١٠٠ لـ ١٠٠٠ طلب بالدفع عند الاستلام. شركة الشحن بتبعت كشف مجمّع، والتاجر ماعندوش طريقة يثبت الطلب اللي اتحصّل والطلب اللي اترجع والفرق اللي اتخصم.',
   'The seller hands over 100 to 1,000 cash-on-delivery orders. The carrier sends one summary statement, and the seller has no way to prove which order was collected, which was returned, and what the difference was deducted for.',
   'evaluating', 'evidence',
   'بحث السوق في ديسمبر ٢٠٢٦: ١١ قطاعاً في مصر، كل قطاع فيه ٤ لـ ٨ شركات برمجيات محلية، ومفيش فئة فاضية. الفجوة اللي ظهرت في كل مرة إن الفلوس نفسها مش مغطاة: مفيش أداة بتثبت التحصيل.',
   'The December 2026 market pass: eleven Egyptian verticals, each with four to eight local software vendors, none empty. The gap that kept appearing was money itself: no tool proves the collection.',
   'منتج يقرأ كشف شركة الشحن ويطابقه بطلبات التاجر، ويطلع الفرق في تقرير واحد قابل للاعتراض على الشركة.',
   'A product that reads the carrier statement, matches it to the seller orders, and produces one statement of the difference that can be disputed with the carrier.',
   '2026-12-31', 10),
  ('prb_settle', 'agent-settlement-on-paper', 'sec_shipping',
   'تسوية المندوب آخر اليوم على الورق', 'The agent settlement is done on paper at the end of the day',
   'مكتب الشحن بيقفل حساب كل مندوب في آخر اليوم: كام سلم، كام حصّل، كام رجع. الحساب بيتم على ورقة، والفرق بيظهر بعد يومين.',
   'The shipping office closes every agent account at the end of the day: how many delivered, how much collected, how many returned. It is done on paper, and the difference shows up two days later.',
   'researching', 'evidence',
   'بحث السوق في ديسمبر ٢٠٢٦: أنظمة الشحن المحلية موجودة، لكنها بتغطي الشحنة، وواجهة تقفيلة المندوب بالتحصيل النقدي أقل تغطية.',
   'The December 2026 market pass: local shipping systems exist, but they cover the parcel; the agent close-out with cash in hand is less covered.',
   'تقفيلة مندوب من شاشة واحدة، بتقارن المحصّل بالمطلوب وتسجل الفرق كحركة لها سبب.',
   'A one-screen agent close-out that compares collected against expected and records the difference as a movement with a reason.',
   '2026-12-31', 20),
  ('prb_stock', 'stock-not-one-truth', 'sec_retail',
   'المخزون مش حقيقة واحدة', 'Stock is not one truth',
   'الفرع والمخزن والكاشير بيعرفوا أرقام مختلفة لنفس المنتج، والجرد الشهري هو اللي بيكشف الفرق بعد ما يبقى خسارة.',
   'The branch, the stockroom and the counter know different numbers for the same product, and the monthly count finds the difference after it has become a loss.',
   'researching', 'hypothesis',
   'مقابلات مع أصحاب محلات لسه ما اتعملتش. الملاحظة جاية من إن أنظمة الكاشير المحلية بتبيع الوحدة على الكاشير، ومخزون الفروع بيتحسب في ملف منفصل.',
   'Shop-owner interviews have not been done yet. The observation comes from local counter systems selling the unit at the counter while branch stock is counted in a separate file.',
   'مخزون واحد بحركات لكل فرع، وتقرير فرق بيتطلب سبب قبل ما يتحفظ.',
   'One stock ledger with movements per branch, and a difference report that asks for a reason before it is saved.',
   '2026-12-31', 40),
  ('prb_noshow', 'appointments-that-vanish', 'sec_clinics',
   'المواعيد بتضيع بدون أثر', 'Appointments vanish without a trace',
   'العيادة بتأكد المواعيد على التليفون، والغياب بيسجل في ذاكرة السكرتيرة، فوقت الطبيب بيضيع ومحدش عارف نسبة الغياب.',
   'The clinic confirms appointments by phone, absence is remembered by the receptionist, the doctor hour is lost and nobody knows the no-show rate.',
   'idea', 'hypothesis',
   'لسه فرضية. اللي اتلاحظ إن أنظمة العيادات المحلية بتبدأ مجاناً وتوصل لـ ٣٩٩ لـ ٥٩٩ جنيه شهرياً، يعني السوق مش فاضي، والميزة اللي بتفرق لازم تكون حاجة تانية.',
   'Still a hypothesis. What was observed is that local clinic systems start free and reach EGP 399 to 599 a month, so the market is not empty and the difference has to be something else.',
   'تأكيد موعد برسالة واحدة، وتسجيل الغياب بضغطة، وتقرير غياب شهري.',
   'One-message appointment confirmation, one-tap absence recording, and a monthly no-show report.',
   '2026-12-31', 60),
  ('prb_whatsapp', 'orders-lost-in-whatsapp', 'sec_restaurants',
   'طلبات الواتساب بتضيع', 'Orders get lost in WhatsApp',
   'المطعم بياخد طلبات على الواتساب والتليفون، والطلب بيتكتب مرتين: مرة للمطبخ ومرة للحساب، وساعات ما بيتكتبش.',
   'The restaurant takes orders on WhatsApp and the phone, and an order is written twice, once for the kitchen and once for the bill, and sometimes not at all.',
   'idea', 'hypothesis',
   'لسه فرضية. أنظمة المطاعم المحلية ماسكة الكاشير والقوائم، والمطاعم الصغيرة بتفضل على الواتساب لأنها مش عايزة نظام.',
   'Still a hypothesis. Local restaurant systems own the counter and menus, and small restaurants stay on WhatsApp because they do not want a system.',
   'استقبال الطلب في مكان واحد، وطبعه للمطبخ، وحسابه في نفس اللحظة.',
   'Take the order in one place, print it for the kitchen, and bill it at the same moment.',
   '2026-12-31', 80)
) AS v(id, slug, sector_id, title_ar, title_en, description_ar, description_en, stage, confidence, evidence_ar, evidence_en, solution_ar, solution_en, last_verified_at, priority)
WHERE NOT EXISTS (SELECT 1 FROM company_problems);

-- ── FAQ ───────────────────────────────────────────────────────────────────
INSERT INTO company_faqs (id, category, question_ar, question_en, answer_ar, answer_en, sort_order, status)
SELECT * FROM (VALUES
  ('faq_what', 'general', 'ZENO بتعمل إيه بالظبط؟', 'What does ZENO actually do?',
   'ZENO شركة برمجيات بتبني أنظمة جاهزة وبتنفذ مشاريع مخصصة. المنتجات الجاهزة أربعة: متجر، بيع وكاشير، شحن، وإدارة للمنصة. والمشاريع المخصصة بتتبني على نفس القاعدة.',
   'ZENO is a software company that builds ready systems and delivers custom projects. Four systems are ready today: a store, sales and counter, shipping, and platform administration. Custom projects are built on the same base.',
   10, 'published'),
  ('faq_prices', 'pricing', 'الأسعار إيه؟', 'What are the prices?',
   'الأسعار بالجنيه المصري، شهري أو سنوي، ومنشورة كاملة على صفحة الباقات. مفيش سعر بيتقال في مكالمة وبسعر تاني على الموقع.',
   'Prices are in Egyptian pounds, monthly or annual, and published in full on the packages page. No price is quoted on a call that differs from the site.',
   20, 'published'),
  ('faq_trial', 'pricing', 'فيه تجربة مجانية؟', 'Is there a free trial?',
   'التجربة موجودة على بعض الباقات، ومدتها بتتحدد من الإدارة. اللي بيحددها هو الباقة اللي بتختارها، وبتظهر في حسابك قبل ما تبدأ.',
   'A trial exists on some packages and its length is set by the platform. What decides it is the package you choose, and it is shown in your account before you start.',
   30, 'published'),
  ('faq_data', 'data', 'البيانات بتاعت مين؟', 'Whose data is it?',
   'بتاعتك. كل عميل ليه قاعدة بيانات لوحده لما يتربط مشروعه، وبيانات تجارته مابتتقرأش من قاعدة المنصة بعد كده. تقدر تطلب نسخة كاملة في أي وقت.',
   'Yours. Every client has a database of his own once his project is linked, and his trading data is not read from the platform database after that. You can ask for a full copy at any time.',
   40, 'published'),
  ('faq_domain', 'general', 'المتجر بيبقى على دومين مين؟', 'Whose domain does the store run on?',
   'على دومينك أنت. النظام بيدعم ربط الدومين، وتشغيله على دومين العميل بيتقفل لحد ما الشهادات والـ DNS تتظبط فعلاً، عشان ما نوعدكش بحاجة مش شغالة.',
   'On your own domain. The platform supports linking a domain, and serving it stays switched off until certificates and DNS are actually configured, so we do not promise something that is not running.',
   50, 'published'),
  ('faq_own_project', 'data', 'أقدر أنقل النظام على قاعدة بياناتي؟', 'Can the system run on my own database?',
   'أيوه، ده مسار موجود ومختبر: العميل بيربط مشروع قاعدة بيانات خاص بيه، والنظام بيتحوّل عليه. المسار بيتم من لوحة الإدارة بمفاتيح بتخص العميل.',
   'Yes, and the path exists and is tested: the client links a database project of his own and the system moves onto it. It is done from the admin panel with keys that belong to the client.',
   60, 'published'),
  ('faq_support', 'support', 'الدعم بيشتغل إزاي؟', 'How does support work?',
   'تذكرة من حسابك، ولها رقم وحالة ووقت استجابة. الوصول لبيانات حسابك من فريق ZENO محتاج موافقة مسجلة منك، وبمدة محددة.',
   'A ticket from your account, with a number, a state and a response time. Access to your account data by the ZENO team needs your recorded approval, for a limited period.',
   70, 'published'),
  ('faq_cancel', 'pricing', 'أقدر ألغي الاشتراك؟', 'Can I cancel?',
   'أيوه، من حسابك، والاشتراك بيفضل شغال لحد آخر المدة المدفوعة. الاشتراك بيتوقف بعدها، والبيانات بتفضل موجودة.',
   'Yes, from your account, and the subscription stays active until the end of the paid period. It stops after that, and the data stays.',
   80, 'published'),
  ('faq_custom', 'general', 'مشروع مخصص بيبدأ إزاي؟', 'How does a custom project start?',
   'بطلب من صفحة عرض السعر. بنقرأ الطلب، وبنسأل الأسئلة الناقصة، وبعدها بنبعت عرض سعر مكتوب فيه النطاق والوقت والسعر. مفيش شغل بيبدأ قبل موافقتك على العرض.',
   'With a request from the quote page. We read it, ask the missing questions, and send a written quote with the scope, the time and the price. No work starts before you approve the quote.',
   90, 'published')
) AS v(id, category, question_ar, question_en, answer_ar, answer_en, sort_order, status)
WHERE NOT EXISTS (SELECT 1 FROM company_faqs);
