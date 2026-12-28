# The three tiers, and where each one is enforced

The screens never hide a section because of the plan. The plan decides what the
**server** allows, and the screen says so in words the merchant can read. Every
limit below is a row in `plan_features`; changing a tier is an edit to a plan,
never a change to code.

## Store Basic

The shop, its products and its link. Nothing else.

| Section | What it does |
| --- | --- |
| المتجر | The shop's own page and its products |
| المنتجات | Add, edit and hide products, with a price and a picture |
| رابط المتجر | The public link customers buy from |

Limits: products, monthly orders, storage — whatever the plan's rows say.

## Store Pro

Everything in Store Basic, with much higher limits, plus:

| Section | What it does |
| --- | --- |
| التصنيفات | Group products into categories |
| العروض والكوبونات | Discount codes with a value and an expiry |
| التقارير | Sales and profit for a period |
| الشحن والتوصيل | Delivery zones and their prices |
| دومين مخصص | The shop answers on the merchant's own domain |
| استيراد Excel | Bring a product list in from a spreadsheet |
| الموظفون | One staff login for the shop |

Higher limits here are values, not code: `products`, `monthly_orders`,
`storage_gb` and the images per product are all rows.

## Business Pro

Everything in Store Pro, plus the full merchant workspace next to the shop:
the cashier, orders, customers, coupons, invoices, the wallet, reports, staff,
returns, store settings, activity, notifications, subscription and company —
the seller/admin panels in full, both of them, on the same account.

## Where the enforcement lives

- `src/services/entitlements.js` reads the tenant's active plan and its
  `plan_features` rows. `assertWithin(tenantId, key, what)` throws an Arabic
  message a merchant can act on; `allows(tenantId, key)` answers for on/off
  features such as coupons or a custom domain.
- The write paths call it before they write. Today that is product creation;
  every other limit follows the same call, not a new mechanism.
- A screen may show a section the plan does not include: the action inside it
  is what the server refuses, with the plan's name in the message.

## Proving it

With the demo tenant's product limit set to its current count (8):

```
store.saveProduct(...) →
وصلت للحد الأقصى في باقة بزنس: 8 منتج. عشان تزود، ارقى الباقة.
```

and the product count stayed at 8. Raising the limit back to 1000 let the same
call through.
