# DAILY_RESEARCH_LOG

One entry per working day, appended, never rewritten. A day with no real research
says so; no entry is ever invented to fill the log.

The rows behind each entry live in the database (`company_opportunities`,
`company_competitors`, `company_sources`, `company_shape_checks`), so the log is a
reading of the data, not a second copy of it.

---

## 2026-12-31 — Egypt, eleven verticals, first pass

**What we looked at.** Eleven software verticals in Egypt: pharmacies, dental
clinics, salons, retail point of sale, restaurants, and six more.

**What we found.** No empty vertical. Every one has four to eight local vendors
writing Arabic software, several with a free tier: pharmacy software free forever
(Dose), dental from free to EGP 399–599 a month, salon booking EGP 349–399, shop
POS EGP 299 a month or EGP 3,000 once, restaurants held by Foodics at EGP 2,849.

**The gap.** Not order management — money movement. Proving, order by order, what
a carrier collected, what it deducted, and what never arrived.

**The bet.** Online sellers; product one is cash-on-delivery reconciliation and
dispute recovery (`opp_cod`), with four more products sequenced behind it
(`opp_dispatch`, `opp_returns`, `opp_einvoice`, `opp_advance`) and one segment
dropped with its reason recorded (`opp_tutoring`).

**What we could not verify.** The founder's actual merchant count, and real loss
figures from named merchants. Both are recorded as open in the opportunity row.

**Confidence.** `evidence` — the vendor landscape was read directly. Not
`verified`: that word is kept for a problem confirmed in client interviews, and no
interviews are recorded yet.

**Sources.** 27 rows in `company_sources`, each with its URL, publisher and the
date it was read: CAPMAS's sixth economic census, the MCIT/CAPMAS e-commerce
survey, ShopRank's store counts, Cloumerce's own COD note and pricing page,
Ordex's settlement page, the carrier and POS price pages, ETA Decision 361/2025,
and the three Reddit threads (marked as search excerpts, because Reddit blocked a
full fetch).

**Recorded as open, not as findings.** Four gaps sit in `company_research_gaps`:
the merchant count, the real COD leak, seller complaints at scale in Facebook
groups, and the authority text behind the EGP 250,000 threshold and the EGP 1,000
penalty (vendor blogs, not the authority page).
