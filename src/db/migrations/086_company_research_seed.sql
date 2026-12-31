-- Day one of the research database, seeded from the one real pass that exists.
--
-- Everything below comes from the market pass of 31 December 2026: eleven
-- Egyptian verticals, four to eight local Arabic vendors in every one, and the
-- price points that were read off the vendors themselves. Nothing is invented to
-- fill a table. Two things that pass could not verify are recorded as unverified
-- rather than dropped, and the full report file (with the per-vendor URLs) was
-- not on this machine when these rows were written, which the source row says.

INSERT INTO company_product_types (id, slug, name_ar, name_en, scope_ar, scope_en, sort_order)
SELECT * FROM (VALUES
  ('ptype_apps', 'mobile-applications', 'تطبيقات الموبايل', 'Mobile applications', 'تطبيق لعميل أو لفريق، أندرويد وiOS.', 'An app for a customer or a team, Android and iOS.', 10),
  ('ptype_sites', 'websites', 'المواقع', 'Websites', 'موقع تعريفي أو بيعي أو حجز.', 'A brochure, selling or booking site.', 20),
  ('ptype_webplat', 'web-platforms', 'منصات الويب', 'Web platforms', 'منصة بحسابات وأدوار وتدفق شغل كامل.', 'A platform with accounts, roles and a full workflow.', 30),
  ('ptype_mgmt', 'management-systems', 'أنظمة الإدارة', 'Business and management systems', 'ERP وCRM وPOS وHRM ومخزون ومحاسبة وفواتير وWMS وشحن وأسطول وحجوزات ومشاريع ومدارس وعيادات ومطاعم وتجزئة وتصنيع ومستندات ودعم وفروع.', 'ERP, CRM, POS, HRM, inventory, accounting, billing, WMS, shipping, fleet, booking, projects, schools, clinics, restaurants, retail, manufacturing, documents, support, multi-branch.', 40),
  ('ptype_saas', 'saas', 'أنظمة SaaS', 'SaaS', 'نظام جاهز باشتراك، متعدد العملاء.', 'A ready system on a subscription, multi-tenant.', 50),
  ('ptype_ai', 'ai-automation', 'الذكاء الاصطناعي والأتمتة', 'AI and automation', 'تصنيف وتلخيص واقتراح وأتمتة خطوات.', 'Classification, summarising, suggestion, and step automation.', 60),
  ('ptype_tools', 'small-tools', 'الأدوات الرقمية الصغيرة', 'Small digital tools', 'أداة واحدة تحل خطوة واحدة.', 'One tool solving one step.', 70),
  ('ptype_api', 'apis-developer', 'واجهات برمجية ومنتجات للمطورين', 'APIs and developer products', 'خدمة برمجية يبني عليها غيرك.', 'A service other developers build on.', 80),
  ('ptype_commerce', 'digital-commerce', 'التجارة الرقمية والأسواق', 'Digital commerce and marketplaces', 'بيع رقمي وسوق يجمع طرفين.', 'Digital selling and a two-sided marketplace.', 90),
  ('ptype_enterprise', 'enterprise-specialised', 'أنظمة المؤسسات المتخصصة', 'Specialised enterprise systems', 'نظام لقطاع واحد بعمق، مش نظام عام.', 'A deep system for one sector, not a general one.', 100)
) AS v(id, slug, name_ar, name_en, scope_ar, scope_en, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM company_product_types);

INSERT INTO company_solution_shapes (id, slug, name_ar, name_en, is_software, sort_order)
SELECT * FROM (VALUES
  ('shape_app', 'mobile-app', 'تطبيق موبايل', 'Mobile app', 1, 10),
  ('shape_site', 'website', 'موقع', 'Website', 1, 20),
  ('shape_platform', 'web-platform', 'منصة ويب', 'Web platform', 1, 30),
  ('shape_mgmt', 'management-system', 'نظام إدارة', 'Management system', 1, 40),
  ('shape_saas', 'saas', 'نظام SaaS', 'SaaS', 1, 50),
  ('shape_tool', 'small-tool', 'أداة صغيرة', 'Small tool', 1, 60),
  ('shape_agent', 'ai-agent', 'وكيل ذكاء اصطناعي', 'AI agent', 1, 70),
  ('shape_api', 'api', 'واجهة برمجية', 'API', 1, 80),
  ('shape_combo', 'combination', 'تركيبة من أكتر من شكل', 'A combination', 1, 90),
  ('shape_non_software', 'non-software', 'حل مش برمجي', 'A non-software answer', 0, 100)
) AS v(id, slug, name_ar, name_en, is_software, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM company_solution_shapes);

INSERT INTO company_sources (id, url, title, publisher, published_at, retrieved_at, note_ar, note_en)
SELECT * FROM (VALUES
  ('src_day1', '', 'المرور الأول على القطاعات البرمجية في مصر', 'ZENO — بحث داخلي', '2026-12-31', '2026-12-31',
   'التقرير الكامل موجود عند المؤسس كملف. وقت كتابة الصف ده الملف مكانش على الجهاز اللي بيشتغل عليه، فالروابط والمصادر لكل مورد ناقصة هنا، والأرقام مسجلة زي ما وردت في التقرير. لازم الملف يترفع تاني وتتضاف صفوف المصادر لكل مورد.',
   'The full report exists as a file with the founder. When this row was written the file was not on the machine this work ran on, so the per-vendor URLs are missing here and the numbers are recorded as they were reported. The file needs to be re-supplied and one source row added per vendor.')
) AS v(id, url, title, publisher, published_at, retrieved_at, note_ar, note_en)
WHERE NOT EXISTS (SELECT 1 FROM company_sources);

INSERT INTO company_competitors (id, sector_id, name, what_ar, what_en, price_note, source_id, verified_at, confidence)
SELECT * FROM (VALUES
  ('cmp_dose', 'sec_clinics', 'Dose', 'برنامج صيدليات', 'Pharmacy software', 'مجاني للأبد', 'src_day1', '2026-12-31', 'evidence'),
  ('cmp_dental', 'sec_clinics', 'أنظمة أسنان محلية', 'إدارة عيادات أسنان', 'Dental practice software', 'يبدأ مجاناً ثم ٣٩٩ لـ ٥٩٩ جنيه شهرياً', 'src_day1', '2026-12-31', 'evidence'),
  ('cmp_salon', 'sec_salons', 'أنظمة حجز صالونات', 'حجز مواعيد الصالونات', 'Salon booking', '٣٤٩ لـ ٣٩٩ جنيه شهرياً', 'src_day1', '2026-12-31', 'evidence'),
  ('cmp_pos', 'sec_retail', 'أنظمة كاشير محلية', 'نقاط بيع وتجزئة', 'Retail point of sale', '٢٩٩ جنيه شهرياً أو ٣٠٠٠ جنيه مرة واحدة', 'src_day1', '2026-12-31', 'evidence'),
  ('cmp_foodics', 'sec_restaurants', 'Foodics', 'إدارة مطاعم', 'Restaurant management', '٢٨٤٩ جنيه شهرياً', 'src_day1', '2026-12-31', 'evidence')
) AS v(id, sector_id, name, what_ar, what_en, price_note, source_id, verified_at, confidence)
WHERE NOT EXISTS (SELECT 1 FROM company_competitors);

INSERT INTO company_opportunities (id, slug, product_type_id, sector_id, problem_id, title_ar, title_en, audience_ar, audience_en, problem_ar, problem_en, evidence_ar, evidence_en, confidence, demand_check, feasibility, chosen_shape_id, shape_reason_ar, shape_reason_en, revenue_note, priority, stage, founder_approved_at)
SELECT * FROM (VALUES
  ('opp_cod', 'cod-reconciliation', 'ptype_saas', 'sec_sellers', 'prb_cod',
   'مطابقة تحصيل الدفع عند الاستلام واسترداد الفرق', 'Cash-on-delivery reconciliation and recovering the difference',
   'تاجر أونلاين بيعمل ١٠٠ لـ ١٠٠٠ طلب في الشهر، معظمها دفع عند الاستلام.',
   'An online seller shipping 100 to 1,000 orders a month, mostly cash on delivery.',
   'التاجر مش قادر يثبت طلب بطلب إيه اللي اتحصّل، وإيه اللي اترجع، وإيه اللي اتخصم. الخلاف مع شركة الشحن بيتحسم بالكشف المجمّع.',
   'The seller cannot prove order by order what was collected, what was returned and what was deducted. A dispute with the carrier is settled by the summary statement.',
   'بحث السوق ٣١ ديسمبر ٢٠٢٦: ١١ قطاعاً، كل قطاع فيه ٤ لـ ٨ موردين محليين، ومفيش فئة فاضية. الفجوة اللي تكررت هي حركة الفلوس نفسها، مش إدارة الطلب. لسه ناقص: عدد تجار المؤسس الفعلي، وأرقام الخسارة الحقيقية عند تجار محددين.',
   'The 31 December 2026 market pass: eleven verticals, four to eight local vendors in each, none empty. The gap that repeated was money movement itself, not order management. Still missing: the founder actual merchant count, and real loss figures from named merchants.',
   'evidence', 'not_done', 'medium', 'shape_combo',
   'التركيبة: منصة ويب للتاجر + قراءة كشوف شركات الشحن + أداة صغيرة للاعتراض على الفرق. الشكل ده بيكسب لأن المشكلة مش في إدخال بيانات، هي في إثبات ومطابقة: محتاج عرض ومقارنة وتقرير قابل للإرسال، ومحتاج يشتغل مع كشوف موجودة أصلاً عند الشركة.',
   'A combination: a web platform for the seller, statement ingestion from the carriers, and a small tool for disputing a difference. It wins because the problem is not data entry, it is proof and matching: it needs a view, a comparison and a sendable statement, and it has to work with statements the carrier already issues.',
   'اشتراك شهري ٧٥٠ لـ ٢٠٠٠ جنيه، أو نسبة من المبالغ المستردة — النسبة محتاجة مراجعة قانونية قبل العرض.',
   10, 'evaluating', NULL)
) AS v(id, slug, product_type_id, sector_id, problem_id, title_ar, title_en, audience_ar, audience_en, problem_ar, problem_en, evidence_ar, evidence_en, confidence, demand_check, feasibility, chosen_shape_id, shape_reason_ar, shape_reason_en, revenue_note, priority, stage, founder_approved_at)
WHERE NOT EXISTS (SELECT 1 FROM company_opportunities);

INSERT INTO company_shape_checks (id, opportunity_id, shape_id, cost_note, effort, verdict, reason_ar, reason_en)
SELECT * FROM (VALUES
  ('sc_cod_combo', 'opp_cod', 'shape_combo', '٣ لـ ٤ شهور لمخرج أول', 'medium', 'chosen', 'الشكل الوحيد اللي بيغطي الإثبات والمطابقة والاعتراض في مسار واحد.', 'The only shape that covers proof, matching and dispute in one path.'),
  ('sc_cod_platform', 'opp_cod', 'shape_platform', '٣ شهور', 'medium', 'considered', 'قريب من المختار، لكن المنصة لوحدها من غير قراءة الكشوف مش بتحل المشكلة.', 'Close to the choice, but a platform without statement ingestion does not solve it.'),
  ('sc_cod_tool', 'opp_cod', 'shape_tool', '٣ لـ ٤ أسابيع', 'low', 'considered', 'أسرع وأرخص، لكنه بيغطي طلب واحد في الشهر مش المطابقة الكاملة.', 'Faster and cheaper, but covers one order a month, not full reconciliation.'),
  ('sc_cod_app', 'opp_cod', 'shape_app', '٤ شهور', 'high', 'rejected', 'التاجر بيدير شغله من اللابتوب، والتطبيق بيضيف تكلفة من غير ما يضيف قدرة.', 'The seller runs this from a laptop; an app adds cost without adding capability.'),
  ('sc_cod_agent', 'opp_cod', 'shape_agent', 'شهرين', 'medium', 'rejected', 'الوكيل الذكي مش مناسب لحساب فلوس: التقرير لازم يكون قابل للتدقيق سطر بسطر.', 'An agent is not right for money: the statement has to be auditable line by line.'),
  ('sc_cod_non', 'opp_cod', 'shape_non_software', '٠', 'low', 'rejected', 'خدمة محاسبية بتشتغل، لكنها مش قابلة للتوسع ولا بتبني أصلاً للمنصة.', 'An accounting service works, but it does not scale and builds no asset.')
) AS v(id, opportunity_id, shape_id, cost_note, effort, verdict, reason_ar, reason_en)
WHERE NOT EXISTS (SELECT 1 FROM company_shape_checks);
