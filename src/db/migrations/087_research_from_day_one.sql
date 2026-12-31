-- The research database, rebuilt from the real day-one report.
--
-- 086 seeded the shape of the research with one placeholder source that said the
-- report file was missing. It is not missing: it is the founder's own pass of
-- 31 December 2026, and this migration replaces the placeholder with the report's
-- actual sources, its competitors and their prices, its five products, and the
-- two things it could not verify. Nothing here is added that the report does not
-- say, and the confidence column keeps the report's own honesty: the vendor
-- landscape was read directly (evidence), nothing was confirmed in interviews
-- (verified), and the two open gaps stay open.

DELETE FROM company_shape_checks;
DELETE FROM company_opportunities;
DELETE FROM company_competitors;
DELETE FROM company_sources;

CREATE TABLE IF NOT EXISTS company_research_gaps (
  id          text PRIMARY KEY,
  topic_ar    text NOT NULL,
  topic_en    text NOT NULL,
  why_ar      text NOT NULL DEFAULT '',
  why_en      text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  owner       text NOT NULL DEFAULT '',
  created_at  text NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  closed_at   text
);

INSERT INTO company_sources (id, url, title, publisher, published_at, retrieved_at, note_ar, note_en)
SELECT * FROM (VALUES
  ('src_capmas_census', 'https://metadata.capmas.gov.eg/ar/index.php/catalog/1948/download/7077', 'التعداد الاقتصادي السادس ٢٠٢٢/٢٣', 'CAPMAS', '2023-01-01', '2026-12-31', '٣.٩ مليون منشأة، التجارة ٥٤.٤٪', '3.9M establishments, trade 54.4%'),
  ('src_egyin_census', 'https://www.egyin.com/article/82691/', 'نتائج التعداد الاقتصادي السادس', 'Egyin', '2025-10-27', '2026-12-31', '', ''),
  ('src_youm7_census', 'https://www.youm7.com/story/2025/11/26/7212299', 'التعداد الاقتصادي: ٣.٩ مليون منشأة', 'Youm7', '2025-11-26', '2026-12-31', '', ''),
  ('src_ahram_ecom', 'https://english.ahram.org.eg/NewsContent/1/2/519406/Egypt/Society/Facebook-pages%2C-WhatsApp-groups-dominate-Egypt%E2%80%99s-e.aspx', 'Facebook pages and WhatsApp groups dominate e-commerce', 'Ahram Online', '2024-03-14', '2026-12-31', 'فيسبوك ٦١.٧٪، واتساب ٣١.٨٪، مواقع ٣.٧٪', 'Facebook 61.7%, WhatsApp 31.8%, websites 3.7%'),
  ('src_shoprank', 'https://shoprank.com/countries/egypt', 'Egypt store counts and stack', 'ShopRank', '2026-12-30', '2026-12-31', '٣٣ ألف متجر موثّق؛ شوبيفاي ٤١.٢٪', '33k verified stores; Shopify 41.2%'),
  ('src_youm7_ecom', 'https://www.youm7.com/story/2025/10/31/7178401', 'حجم التجارة الإلكترونية وعدد المنشآت', 'Youm7', '2025-10-31', '2026-12-31', '٢١.٨ ألف منشأة', '21.8k establishments'),
  ('src_cloumerce_stats', 'https://cloumerce.com/blog/egypt-ecommerce-statistics', 'Egypt e-commerce statistics', 'Cloumerce', '2026-09-21', '2026-12-31', 'الدفع عند الاستلام ٤٥ لـ ٧٠٪ من الطلبات', 'COD is 45-70% of orders'),
  ('src_cloumerce_pricing', 'https://www.cloumerce.com/pricing', 'Cloumerce pricing', 'Cloumerce', '', '2026-12-31', '٣٠ دولار شهرياً، وبيعرض سؤال «كام فلوس عند شركات الشحن؟»', '$30/month, and it leads with "how much money is with your couriers"'),
  ('src_ordex_cod', 'https://ordexx.com/modules/cod-settlement', 'COD settlement', 'Ordex', '2026-10-30', '2026-12-31', 'بيعرض أنماط الفشل: طلبات اتسلّمت وما اتحوّلتش، مرتجعات محسوبة بشحن ذهاب وعودة، أسعار مناطق مختلفة، وطلبات ناقصة من الكشف', 'Lists the failure modes: delivered-not-transferred, returns charged both ways, zone fees, orders missing from the statement'),
  ('src_rabehni_cod', 'https://rabehni.com/features/cod-reconciliation', 'COD reconciliation', 'Rabehni', '', '2026-12-31', '', ''),
  ('src_growthmerce', 'https://growthmerce.com/platform/order-management/', 'Order management and pricing', 'Growthmerce', '', '2026-12-31', 'من ٥٠ دولار شهرياً', 'From $50/month'),
  ('src_expandcart', 'https://expandcart.com/en/pricing-2', 'Pricing', 'ExpandCart', '', '2026-12-31', '١٩ و٣٩ دولار على صفحته؛ سعر الجنيه في مقارنة منافس غير مؤكد', '$19/$39 on its own page; the EGP figure on a competitor comparison is unverified'),
  ('src_ebda_compare', 'https://ebda.app/en/compare/expandcart/', 'Ebda vs ExpandCart', 'Ebda', '', '2026-12-31', '١٬٤٩٠ لـ ٩٬٩٩٠ جنيه شهرياً', 'EGP 1,490 to 9,990 a month'),
  ('src_foodics', 'https://www.foodics.com/foodics-pricing-egypt/', 'Foodics pricing Egypt', 'Foodics', '', '2026-12-31', '٢٬٨٤٩ جنيه شهرياً (Basic، فوترة سنوية)', 'EGP 2,849/month (Basic, annual billing)'),
  ('src_kashir', 'https://kashir.net/pricing', 'Kashir pricing', 'Kashir', '', '2026-12-31', '٢٩٩ لـ ٧٩٩ جنيه شهرياً', 'EGP 299 to 799 a month'),
  ('src_tijar', 'https://tijar.app/en/cashier-software-price', 'TIJAR cashier licence', 'TIJAR', '', '2026-12-31', '٣٬٠٠٠ جنيه مرة واحدة', 'EGP 3,000 once'),
  ('src_dose', 'https://doseshq.com/pricing', 'Dose pricing', 'Dose', '', '2026-12-31', 'مجاني للأبد', 'Free forever'),
  ('src_dawaay', 'https://dawaay.com/ar/pricing/', 'Dawaay pricing', 'Dawaay', '', '2026-12-31', 'مجاني السنة الأولى', 'Free for the first year'),
  ('src_eta_361', 'https://eta.gov.eg/ar/news/sdwr-qrar-rqm-361-lsnt-2025-alkhas-balmrhlt-alfryt-alawly-mn-almrhlt-alryysyt-altast-lmnzwmt', 'قرار ٣٦١ لسنة ٢٠٢٥ — المرحلة التاسعة للإيصال الإلكتروني', 'ETA', '2025-09-25', '2026-12-31', 'المرحلة الفرعية الأولى بدأت ١٥ نوفمبر ٢٠٢٥', 'First sub-phase live 15 November 2025'),
  ('src_bdc_200', 'https://bdcbiz.com/en/blog/main-en/eta-e-invoicing', 'ETA e-invoicing', 'BDC', '2026-08-09', '2026-12-31', 'مسار البوابة بيطلب إقرارين، ومنهم حد ٢٠٠ فاتورة شهرياً', 'The portal route needs two declarations, one of them a 200-invoice monthly ceiling'),
  ('src_felukaa_threshold', 'https://felukaa.com/community/blog/egypt-e-invoicing-threshold-cut-2026', 'E-invoicing threshold cut', 'Felukaa', '2026-09-21', '2026-12-31', 'الحد ٢٥٠ ألف جنيه، وغرامة ١٠٠٠ جنيه يومياً — من مدونة مورد، مش من نص المصلحة', 'EGP 250,000 threshold and EGP 1,000/day penalty — from a vendor blog, not the authority text'),
  ('src_2b_threshold', 'https://www.2b-cs.com/blog/2b-1/e-invoicing-egypt-compliance-guide-39', 'E-invoicing compliance guide', '2B', '2026-01-19', '2026-12-31', 'بيستشهد بقرار ٢٨١/٢٠٢٥', 'Cites Resolution 281/2025'),
  ('src_almasry_tutoring', 'https://www.almasryalyoum.com/news/details/2616183', 'مراكز الدروس الخصوصية: ١٠٠ ألف مركز و١٣٦ مليار جنيه', 'Almasry Alyoum', '2022-06-07', '2026-12-31', '', ''),
  ('src_elwatan_tutoring', 'https://www.elwatannews.com/news/details/5724250', 'غلق ٩٧٬٩٨٨ مركزاً في حملة واحدة', 'ElWatan', '2021-10-02', '2026-12-31', '', ''),
  ('src_reddit_ecommerce', 'https://www.reddit.com/r/Ecommerce_eg/comments/1vxirea/', '٢٠٠ أوردر يومياً والمشاكل اللي بتيجي معاها', 'r/Ecommerce_eg', '2026-08-01', '2026-12-31', 'مقتطف بحث فقط — ريديت منع الجلب الكامل', 'Search excerpt only; Reddit blocked full fetch'),
  ('src_reddit_startup', 'https://www.reddit.com/r/StartupEgyptHub/comments/1t6memr/', 'الطلبات اللي ما بتوصلش كخسارة مباشرة', 'r/StartupEgyptHub', '2026-05-01', '2026-12-31', 'مقتطف بحث فقط', 'Search excerpt only'),
  ('src_reddit_misr', 'https://www.reddit.com/r/Misr/comments/1dbpktr/', 'هي شركات الشحن اتعبطت؟', 'r/Misr', '2024-06-01', '2026-12-31', 'مقتطف بحث فقط', 'Search excerpt only')
) AS v(id, url, title, publisher, published_at, retrieved_at, note_ar, note_en)
WHERE NOT EXISTS (SELECT 1 FROM company_sources);

INSERT INTO company_competitors (id, sector_id, name, what_ar, what_en, price_note, source_id, verified_at, confidence)
SELECT * FROM (VALUES
  ('cmp_foodics', 'sec_restaurants', 'Foodics', 'إدارة مطاعم وكاشير (ماسك POSRocket من ٢٠٢٢)', 'Restaurant and POS (owns POSRocket since 2022)', '٢٬٨٤٩ جنيه شهرياً', 'src_foodics', '2026-12-31', 'evidence'),
  ('cmp_kashir', 'sec_retail', 'Kashir', 'كاشير وتجزئة', 'Counter and retail', '٢٩٩ لـ ٧٩٩ جنيه شهرياً', 'src_kashir', '2026-12-31', 'evidence'),
  ('cmp_tijar', 'sec_retail', 'TIJAR', 'كاشير', 'Counter', '٣٬٠٠٠ جنيه مرة واحدة (ترخيص مدى الحياة)', 'src_tijar', '2026-12-31', 'evidence'),
  ('cmp_dose', 'sec_clinics', 'Dose', 'برنامج صيدليات', 'Pharmacy software', 'مجاني للأبد', 'src_dose', '2026-12-31', 'evidence'),
  ('cmp_dawaay', 'sec_clinics', 'Dawaay', 'برنامج صيدليات', 'Pharmacy software', 'مجاني السنة الأولى', 'src_dawaay', '2026-12-31', 'evidence'),
  ('cmp_cloumerce', 'sec_sellers', 'Cloumerce', 'تشغيل طلبات ومخزون وشحن وتحصيل دفع عند الاستلام', 'Orders, stock, couriers and COD tracking', '٣٠ دولار شهرياً', 'src_cloumerce_pricing', '2026-12-31', 'evidence'),
  ('cmp_growthmerce', 'sec_sellers', 'Growthmerce', 'إدارة طلبات', 'Order management', 'من ٥٠ دولار شهرياً', 'src_growthmerce', '2026-12-31', 'evidence'),
  ('cmp_expandcart', 'sec_sellers', 'ExpandCart', 'متجر إلكتروني', 'Online store', '١٩ و٣٩ دولار شهرياً على صفحته', 'src_expandcart', '2026-12-31', 'evidence'),
  ('cmp_ebda', 'sec_sellers', 'Ebda', 'متجر إلكتروني', 'Online store', '١٬٤٩٠ لـ ٩٬٩٩٠ جنيه شهرياً', 'src_ebda_compare', '2026-12-31', 'evidence'),
  ('cmp_ordex', 'sec_sellers', 'Ordex', 'وحدة تسوية الدفع عند الاستلام', 'COD settlement module', 'غير مسجل', 'src_ordex_cod', '2026-12-31', 'evidence'),
  ('cmp_rabehni', 'sec_sellers', 'Rabehni', 'مطابقة تحصيل الدفع عند الاستلام', 'COD reconciliation', 'غير مسجل', 'src_rabehni_cod', '2026-12-31', 'evidence')
) AS v(id, sector_id, name, what_ar, what_en, price_note, source_id, verified_at, confidence)
WHERE NOT EXISTS (SELECT 1 FROM company_competitors);

INSERT INTO company_opportunities (id, slug, product_type_id, sector_id, problem_id, title_ar, title_en, audience_ar, audience_en, problem_ar, problem_en, evidence_ar, evidence_en, confidence, demand_check, feasibility, chosen_shape_id, shape_reason_ar, shape_reason_en, revenue_note, priority, stage, founder_approved_at)
SELECT * FROM (VALUES
  ('opp_cod', 'cod-reconciliation', 'ptype_saas', 'sec_sellers', 'prb_cod',
   'فلوسي — مطابقة تحصيل الدفع عند الاستلام واسترداد الفرق', 'Filosi — cash-on-delivery reconciliation and dispute recovery',
   'تاجر أونلاين ١٠٠ لـ ١٠٠٠ طلب شهرياً، ومعظم طلباته دفع عند الاستلام.', 'An online seller shipping 100-1,000 orders a month, mostly cash on delivery.',
   'التاجر مش قادر يثبت طلب بطلب إيه اللي اتحصّل، وإيه اللي اتخصم، وإيه اللي ما اتحوّلش. الخلاف بيتحسم بكشف مجمّع من شركة الشحن.', 'The seller cannot prove order by order what was collected, deducted, or never transferred. The dispute is settled by one summary statement from the carrier.',
   '١١ قطاعاً، كل قطاع فيه ٤ لـ ٨ موردين محليين، ومفيش فئة فاضية. طبقة التسجيل بقت سلعة بـ ٣٠ لـ ٥٠ دولار شهرياً. الخمسة اللي بيبيعوا مطابقة تحصيل بيعرضوا نفس أنماط الفشل. الدفع عند الاستلام ٤٥ لـ ٧٠٪ من الطلبات.', 'Eleven verticals, four to eight local vendors in each, none empty. The recording layer is a commodity at $30-50/month. The five vendors selling reconciliation list the same failure modes. COD is 45-70% of orders.',
   'evidence', 'not_done', 'medium', 'shape_combo',
   'تركيبة: منصة ويب للتاجر + قراءة كشوف شركات الشحن + أداة اعتراض. الشكل ده بيكسب لأنه بيثبت ويطابق ويبعت، وبيشتغل فوق أي نظام التاجر شغال عليه من غير ترحيل.',
   'A combination: a seller web platform, statement ingestion from the carriers, and a dispute tool. It wins because it proves, matches and sends, and it works on top of whatever stack the seller already runs, with no migration.',
   '٧٥٠ لـ ٢٠٠٠ جنيه شهرياً، أو ١٥٪ من المبالغ المستردة في أول ٦٠ يوم ثم مبلغ ثابت. النسبة محتاجة مراجعة قانونية قبل العرض.',
   10, 'evaluating', NULL),
  ('opp_dispatch', 'multi-courier-dispatch', 'ptype_saas', 'sec_sellers', 'prb_cod',
   'شحنة — توزيع على أكتر من شركة شحن بقواعد تكلفة', 'Shahna — multi-courier dispatch with cost rules',
   'نفس التاجر، وبالأخص اللي بيوزع على أكتر من شركة شحن.', 'The same seller, especially one splitting volume across carriers.',
   'مسؤول التشغيل بيختار شركة الشحن بالعادة، فالطلب بيطلع بسعر غلط أو لمحافظة الشركة ضعيفة فيها.', 'The ops person picks the carrier by habit, so an order goes out at the wrong rate or to a governorate that carrier serves badly.',
   'الموردين بيسيبوا الاختيار للتاجر أو بيدّوا بوابة الشركة نفسها. مفيش طرف محايد بيقارن.', 'Vendors leave the choice to the seller or hand over the carrier own portal. Nobody neutral compares.',
   'evidence', 'not_done', 'medium', 'shape_combo',
   'منصة ويب + قواعد تسعير لكل شركة ومنطقة، لأن القرار محتاج بيانات من المطابقة اللي في المنتج الأول.',
   'A web platform plus rate rules per carrier and zone, because the decision needs the reconciliation history from product one.',
   '٥٠٠ لـ ١٥٠٠ جنيه شهرياً.', 20, 'researching', NULL),
  ('opp_returns', 'returns-triage', 'ptype_saas', 'sec_sellers', 'prb_cod',
   'مرتجع — فرز المرتجعات وإعادة بيعها', 'Margea — returned-goods triage and resale',
   'تاجر فوق ٣٠٠ طلب شهرياً.', 'A seller above ~300 orders a month.',
   'المرتجعات بترجع شنط مخزون غير معروف، فبتتكتب خسارة أو بتقعد شهور، والتاجر بيدفع الشحن مرتين.', 'Returns come back as bags of unidentified stock, get written off or sit for months, and the seller pays shipping twice.',
   'مفيش حل مصري مخصص اتلاقى؛ أقرب حاجة وحدات مخزون عامة.', 'No Egypt-specific product was found; the closest is a general inventory module.',
   'hypothesis', 'not_done', 'medium', 'shape_app',
   'تطبيق موبايل للفرز على أرض المخزن: المسح بالكاميرا هو الفعل الأساسي، والويب مش مناسب له.',
   'A mobile app for grading on the warehouse floor: camera scanning is the core action, and a web page is wrong for it.',
   '٥٠٠ لـ ١٠٠٠ جنيه شهرياً أو رسم لكل قطعة.', 30, 'idea', NULL),
  ('opp_einvoice', 'eta-einvoice', 'ptype_mgmt', 'sec_retail', 'prb_cod',
   'فاتورة — الإيصال والفاتورة الإلكترونية جوه مسار الطلب', 'Fattoura — e-invoice and e-receipt inside the order flow',
   'تاجر بيصدّر طلباته للمحاسب آخر الشهر.', 'A seller exporting orders to an accountant monthly.',
   'التأخير في الإرسال بيخلي التكلفة غير قابلة للخصم، والغرامة بتحل مع انخفاض الحد.', 'Late submission makes the cost non-deductible, and the penalty lands as the threshold falls.',
   'التكامل الإلكتروني إجباري، لكن الطبقة دي أكتر حاجة متسلعة: مكاتب المحاسبة وشركات الكاشير والاتصالات بيبيعوها.', 'E-invoicing is mandatory, but this layer is the most commoditised: accounting firms, POS vendors and Telecom Egypt all sell it.',
   'evidence', 'not_done', 'easy', 'shape_mgmt',
   'نظام إدارة مرتبط بمسار الطلب، يُباع مدمجاً لا منفرداً.', 'A management system wired into the order flow, sold bundled rather than standalone.',
   '٣٠٠ لـ ٨٠٠ جنيه شهرياً، مدمج.', 60, 'evaluating', NULL),
  ('opp_advance', 'cod-advance', 'ptype_enterprise', 'sec_sellers', 'prb_cod',
   'سلفة — سلفة على تحصيل مُتحقَّق منه', 'Salfa — advance against verified COD receivables',
   'تاجر عنده ٣ لـ ٦ شهور مطابقة نظيفة.', 'A seller with a clean three to six month reconciliation history.',
   'التاجر كسب الفلوس بس ما يقدرش يصرفها ٧ لـ ٣٠ يوم، فقدرته على شراء مخزون متقفلة.', 'The seller has earned the money but cannot spend it for 7-30 days, which caps how much stock he can buy.',
   'البنوك مش بتلمس التذاكر دي، وشركات التقسيط بتخدم المستهلك مش مستحقات التاجر.', 'Banks will not touch these tickets, and BNPL players serve consumers, not seller receivables.',
   'hypothesis', 'not_done', 'hard', 'shape_combo',
   'منصة + شريك تمويل. ده مش بيع برمجيات، ده نشاط إقراض برخصة ومخاطر تعثر — لازم موافقة المؤسس وقرار قانوني قبل أي سطر كود.',
   'A platform plus a funding partner. This is not software selling, it is a lending business with licensing and default risk — it needs the founder approval and a legal decision before a line of code.',
   'خصم ٢ لـ ٤٪ لكل ٣٠ يوم، مش اشتراك.', 90, 'idea', NULL),
  ('opp_tutoring', 'tutoring-centre-ops', 'ptype_mgmt', 'sec_education', NULL,
   'إدارة مراكز الدروس — مرفوضة', 'Tutoring centre operations — dropped',
   '١٠٠ ألف مركز دخل سنوي ١٣٦ مليار جنيه.', '100,000 centres, EGP 136bn a year.',
   'رسوم وحضور وتواصل مع ولي الأمر ومدفوعات المدرسين.', 'Fees, attendance, parent messaging and teacher payouts.',
   'المراكز بتتقفل بأفواج: ٩٧٬٩٨٨ مركزاً اتقفلوا في حملة واحدة ٢٠٢١، وأدوات موجودة بتبيع نفس الحاجة بسعر قليل.', 'The centres are closed in waves: 97,988 were shut in one 2021 campaign, and existing tools sell the same thing cheaply.',
   'evidence', 'done', 'easy', NULL,
   'اترفضت: العميل نفسه ممكن يتشال قانونياً.', 'Dropped: the customer base can be legally deleted.',
   '', 200, 'archived', NULL)
) AS v(id, slug, product_type_id, sector_id, problem_id, title_ar, title_en, audience_ar, audience_en, problem_ar, problem_en, evidence_ar, evidence_en, confidence, demand_check, feasibility, chosen_shape_id, shape_reason_ar, shape_reason_en, revenue_note, priority, stage, founder_approved_at)
WHERE NOT EXISTS (SELECT 1 FROM company_opportunities);

INSERT INTO company_shape_checks (id, opportunity_id, shape_id, cost_note, effort, verdict, reason_ar, reason_en)
SELECT * FROM (VALUES
  ('sc_cod_combo', 'opp_cod', 'shape_combo', '٣ لـ ٤ أسابيع للمخرج الأول', 'medium', 'chosen', 'الشكل الوحيد اللي بيغطي الإثبات والمطابقة والاعتراض في مسار واحد.', 'The only shape that covers proof, matching and dispute in one path.'),
  ('sc_cod_saas', 'opp_cod', 'shape_saas', '٣ شهور', 'medium', 'considered', 'قريب، لكن SaaS لوحده من غير قراءة كشوف الشركات مش بيحل المشكلة.', 'Close, but SaaS without carrier statement ingestion does not solve it.'),
  ('sc_cod_tool', 'opp_cod', 'shape_tool', '٣ لـ ٤ أسابيع', 'low', 'considered', 'أسرع وأرخص، لكنه بيغطي طلب واحد مش المطابقة الكاملة.', 'Faster and cheaper, but covers one order, not full reconciliation.'),
  ('sc_cod_app', 'opp_cod', 'shape_app', '٤ شهور', 'high', 'rejected', 'التاجر بيدير من اللابتوب؛ التطبيق تكلفة من غير قدرة.', 'The seller works from a laptop; an app adds cost without capability.'),
  ('sc_cod_agent', 'opp_cod', 'shape_agent', 'شهرين', 'medium', 'rejected', 'حساب الفلوس لازم يكون قابل للتدقيق سطر بسطر، مش اقتراح.', 'Money has to be auditable line by line, not suggested.'),
  ('sc_cod_non', 'opp_cod', 'shape_non_software', '٠', 'low', 'rejected', 'خدمة محاسبية بتشتغل لكنها مش قابلة للتوسع.', 'An accounting service works but does not scale.'),
  ('sc_disp_combo', 'opp_dispatch', 'shape_combo', 'شهرين', 'medium', 'chosen', 'قواعد + بيانات من المطابقة = قرار توزيع مبني على نتيجة فعلية.', 'Rules plus reconciliation data means dispatch decided on actual results.'),
  ('sc_disp_tool', 'opp_dispatch', 'shape_tool', '٣ أسابيع', 'low', 'considered', 'أداة صغيرة كافية لو التاجر عنده شركتين بس.', 'A small tool is enough if the seller has only two carriers.'),
  ('sc_ret_app', 'opp_returns', 'shape_app', '٦ أسابيع', 'medium', 'chosen', 'الفرز بيحصل في المخزن بكاميرا، والتطبيق هو الفعل.', 'Grading happens in the warehouse with a camera; the app is the action.'),
  ('sc_ret_platform', 'opp_returns', 'shape_platform', '٣ شهور', 'high', 'rejected', 'منصة ويب في مخزن بضاعة مش هتستخدم.', 'A web platform is not used on a warehouse floor.'),
  ('sc_inv_mgmt', 'opp_einvoice', 'shape_mgmt', '٤ أسابيع', 'low', 'chosen', 'الإيصال جزء من مسار الطلب، مش أداة مستقلة.', 'The receipt is part of the order flow, not a standalone tool.'),
  ('sc_inv_tool', 'opp_einvoice', 'shape_tool', '٣ أسابيع', 'low', 'considered', 'أداة مستقلة ممكنة، لكنها بتخلي العميل يقارنها بالمحاسب.', 'A standalone tool is possible, but it makes the buyer compare it to his accountant.'),
  ('sc_adv_combo', 'opp_advance', 'shape_combo', '٦ شهور + شريك تمويل', 'high', 'chosen', 'التمويل محتاج تاريخ مطابقة وعلاقة شحن، وده اللي بيبني الحاجز.', 'Lending needs reconciliation history and the shipping relationship, which is what builds the moat.'),
  ('sc_adv_non', 'opp_advance', 'shape_non_software', '—', 'medium', 'considered', 'شريك تمويل لوحده ممكن، لكن من غير بياناتنا مفيش تسعير مخاطر.', 'A funding partner alone could work, but without our data there is no risk pricing.')
) AS v(id, opportunity_id, shape_id, cost_note, effort, verdict, reason_ar, reason_en)
WHERE NOT EXISTS (SELECT 1 FROM company_shape_checks);

-- The two things day one could not verify, kept open rather than dropped.
INSERT INTO company_research_gaps (id, topic_ar, topic_en, why_ar, why_en, status, owner)
SELECT * FROM (VALUES
  ('gap_merchant_count', 'عدد تجار المنصة', 'The platform merchant count',
   'الحجة كلها «رخيص نخدمه» بتعتمد على الرقم ده. ٢٠٠٠ تاجر نشط معناها المنتج الأول زيادة على باقة موجودة؛ ٥٠ معناها بيع بارد زي أي شركة.',
   'The whole "cheap to serve" argument depends on this number. 2,000 active merchants means product one is an upsell; 50 means cold sales like any startup.', 'open', 'المؤسس'),
  ('gap_cod_leak', 'حجم التسريب الحقيقي في التحصيل', 'The real size of the COD leak',
   'مفيش قياس مصري مستقل لخسارة التجار في تسوية شركات الشحن. نسبة ١ لـ ٣٪ تقدير مش دليل، وأول عشر مكالمات بيع لازم تقيسه قبل تثبيت السعر.',
   'There is no independent Egyptian measurement of what sellers lose in courier settlement. The 1-3% figure is an estimate, not evidence, and the first ten sales calls should measure it before any price is fixed.', 'open', 'المؤسس'),
  ('gap_facebook_groups', 'شكاوى التجار على نطاق واسع', 'Seller complaints at scale',
   'أعلى الشكاوى في جروبات فيسبوك، ومقدرتش أقراها. المؤسس يقدر في ليلة، وده أرخص دليل ناقص في التقرير.',
   'The loudest complaints live in Facebook groups, which could not be read here. The founder can read them in an evening; it is the cheapest missing evidence in the report.', 'open', 'المؤسس'),
  ('gap_eta_text', 'نص المصلحة لقرار الحد والغرامة', 'The authority text for the threshold and the penalty',
   'حد ٢٥٠ ألف جنيه وغرامة ١٠٠٠ جنيه يومياً جايين من مدونات موردين بتستشهد بقرار ٢٨١/٢٠٢٥، مش من صفحة المصلحة. لازم يتأكد على eta.gov.eg قبل ما يتقال لعميل.',
   'The EGP 250,000 threshold and the EGP 1,000/day penalty come from vendor blogs citing Resolution 281/2025, not from the authority page. Verify on eta.gov.eg before quoting it to a customer.', 'open', 'المؤسس')
) AS v(id, topic_ar, topic_en, why_ar, why_en, status, owner)
WHERE NOT EXISTS (SELECT 1 FROM company_research_gaps);
