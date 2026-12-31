# The look: the reference's numbers, and where ZENO departs from them

Two deviations from the draft this was built with, both required by the founder's rule that the merchant platform does not change:

1. The stylesheet keys on `body.page-company` only. The draft also matched the merchant about body class, which would have restyled a page the founder said stays exactly as it is. A test asserts the merchant `/about` keeps its own body class, does not load the look, and renders byte-identically.
2. `/pricing` was **not** given the company body class. It is a merchant page that shares the `public` body class with `/register` and `/login`; adding the company surface to it would have changed a merchant page. The company site links to it as the merchant's price list, and a company-hosted price list is an open question for the founder.

The founder photograph stays on the company about page, and its size is now set by the stylesheet: it used to render at its intrinsic 720x960, which made that column 1134px tall with 900px of empty ground beside it on a wide screen. It is now a capped 3:4 portrait.

# DOPAMINE's look, in numbers, and how it lands on ZENO

Reference: **https://dopamine90.lovable.app** — «DOPAMINE — شغّل شركتك من منصة واحدة».
Two systems, each on its own link: «دوبامين للشحن» and «دوبامين للتاجر». Pages captured
2027-01-01: `/` (landing), `/systems` (the products/pricing area), `/request/shipping`
(how they present one product), `/auth` (sign-in), at 360px and 1440px.

Every number below is read from the live page with `getComputedStyle` and
`getBoundingClientRect`, not estimated from the pictures.

## The skeleton

| what | DOPAMINE (measured) | ZENO after this patch |
| --- | --- | --- |
| page ground | `#080610`, near-black | `#050B14`, ZENO navy pushed to near-black |
| light | one aura, `radial-gradient(60% 50% at 50% 0%, rgba(109,0,201,.45), transparent 70%)` | same geometry, `rgba(27,107,255,.30)` |
| texture | 1px grid, `#221B32`, 64px cells, fading out below the hero | 1px grid, `rgba(120,170,255,.07)`, 64px, masked out by 780px |
| column | 1152px, 20px gutters | 1152px, 20px gutters |
| header | 72px tall, 20px padding, no rule, no fill | 72px, no rule, transparent |
| block rhythm | 64px between blocks; a 1px rule is the only seam | 64px (72 desktop), `1px` rule, no shadow anywhere |
| hero air | 112px above the heading, 48px below (32px on a phone) | 104px / 32px |
| card | radius **26px**, 1px border `#221B32`, fill `card/70` + `backdrop-blur`, padding 24 (phone) / 32, **no shadow** | radius 26px, `rgba(120,170,255,.16)` hairline, `rgba(11,33,56,.70)` + `blur(6px)`, 24/32, no shadow |
| controls | radius **12px**, 40px tall, 14px/500 | radius 12px, 40px, 14px/500 |
| radii set | 12 (controls), 18 (small), 26 (cards), pill | identical |
| type | h1 60/700/1.25 desktop · 36/700/1.25 phone · h2 24/700/32 · h3 18/600/28 · body 16/400/24 · small 14/400/20 · meta 12/400/16 | identical scale; h1 60/700/1.15 desktop, 36 phone |
| heading cap | 768px (max-w-3xl) | 768px |
| sub-line | 16–18px, muted, capped 640px, centred | same |
| the coloured word | one phrase inside the h1, gradient text `linear-gradient(135deg,#9D51FF,#CE74FF)` | `linear-gradient(135deg,#1B6BFF,#4F9BFF)` |
| primary CTA | gradient fill + `0 0 0 1px rgba(157,81,255,.4), 0 10px 40px -10px rgba(157,81,255,.6)` | same two shadows in blue |
| second CTA | page colour, 1px hairline, no glow | same |
| kicker pill | 30px tall, pill radius, hairline, translucent, 12px muted, 24px below it | same, on `.about-kicker` / `.badge` |
| grid gap | 20px | 20px |
| sign-in | one 448×410 card, radius 26, glow, logo above, **nothing below**, `scrollHeight == viewport` | not on the company surface |

**Deliberately absent on DOPAMINE, and kept absent here:** card shadows, a second accent
hue, photographs and logos in the body, icon-per-line lists, decorative serif, a heavy
footer, gradients on more than the CTA and the one heading phrase.

## How it is applied

`company-dopamine.css` is one stylesheet, loaded after `company.css` on the company
surface only. It changes no markup, no copy, no route.

1. `<link rel="stylesheet" href="/assets/company-dopamine.css?v=1">` after the
   `company.css` link in the company layout.
2. The coloured word needs a span. `/about` already has one (`.about-title-accent`).
   Every other page needs either the span in its h1 template, or the 8-line
   `company-heading.js` that wraps the word `ZENO` inside the page heading. Preferred:
   the template span, so the look does not depend on script.
3. `/pricing` carries `<body class="public ">` — the same class as the merchant
   `/register` and `/login`. **Do not key the stylesheet on `body.public`.** Add
   `page-company` to the pricing page's body class so it joins the surface.
   `/about` is `page-about`, so the stylesheet matches both.

## What moved, and what did not

- Moved: the phone header. It used to wrap the seven nav links into four rows, with the
  logo and the two doors colliding. It is now one row for brand + doors and one
  scrollable row for the nav, which is the reference's 64px head.
- Moved: the form pages (`/quote`, `/contact`, `/consultation`) now centre their heading
  above the card, as every DOPAMINE page does. Same words, same order.
- Not moved: the eight category cards stay four-up on a wide screen. The reference is
  two-up because it sells two products; four keeps ZENO's eight cards in even rows.
- Not removed: the founder photograph on `/about`. The reference carries no photographs,
  but that one is a fact about the company, not decoration.
- Not added: the reference's kicker pill has no counterpart on six pages, and no copy was
  invented to make one.
