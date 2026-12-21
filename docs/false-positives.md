# False positives register

Every rule in slop-verifier is a heuristic. This file records reported false alarms and what was
decided, so thresholds change for a reason and the same case is not argued twice.

Decisions: **threshold** (rule changed), **exception** (legitimate; use `exceptions` in
`slop.config.*` or `data-slop-ignore`), **off** (rule removed from a preset), **won't fix**.

| Date | Rule | Case | Decision |
|---|---|---|---|
| 2026-09 | `glassmorphism` | Blurred sticky header, nav, `[role=banner]` and mobile sticky CTA bar | threshold: site chrome is exempt in both the DOM and the source runner (regression fixture `tests/fixtures/source/boilerplate-theme.css`) |
| 2026-09 | `glassmorphism` | `dialog::backdrop { backdrop-filter: blur() }` behind a modal (benchmark: astra) | threshold: `::backdrop` is exempt like site chrome |
| 2026-09 | `icon-card-grid` | Accordion list of services with a trailing chevron icon in every row | threshold: the icon must precede the heading, and at least two cards must sit side by side |
| 2026-09 | `unsourced-stat` | Phone numbers and postcodes set in large type ("782 512 391", "01-864") | threshold: digit groups of 7+ digits without a unit are not stats |
| 2026-09 | `system-font-only` | `ui-monospace` stack used for small technical labels | threshold: monospace generics are no longer system faces for this rule |
| 2026-09 | (none) | Em and en dashes in Polish copy | won't add a rule: in Polish they are correct typography |
| 2026-09 | `cream-background` | Bakeries, cafés, paper and craft businesses | exception: P3 only, documented in the rule's `falsePositives` |
| 2026-09 | `accent-word` | Editorial brands that use italic emphasis as identity | exception with the brandbook reference |
| 2026-12 | `cliche-copy` | "Kompleksowa obsługa samochodów osobowych" as the only stock phrase in a caption (benchmark: astra, fable) | threshold: outside h1-h3, the hero lead, title and meta description, phrases count only when the page uses 3+ different list entries; blockquote and q are skipped |
| 2026-12 | `emoji-icon` | Arrows and stars (↗ →, ★) in links and ratings matched by a wider `Extended_Pictographic` prototype (4 benchmark mockups) | won't widen: the rule stays on `Emoji_Presentation` (or a pictograph with VS16); regression fixture `tests/fixtures/dom/emoji-guard.html` |
| 2026-12 | `cliche-copy` | Customer quotes and reviews ("Profesjonalna obsługa i konkurencyjne ceny" in a review card, a `<q>` inside a `<p>`), negations ("nieprofesjonalną obsługę") and a tailor's "Garnitur szyty na miarę" | threshold: body text skips quotes, cite, quotation marks and review/testimonial/opinion blocks; stems start at a word boundary; "szyte na miarę" needs an abstract noun before it |
| 2026-12 | `emoji-icon`, `icon-card-grid` | "©️ 2026" in a footer; three review cards each opening with ⭐ | threshold: ©️ ®️ ™️ are not emoji icons; a star on every card is a rating, not an icon grid |
| 2026-12 | `eyebrow-pill` | Rounded phone button `header > a[href^="tel:"]` ("512 345 678") in the header bar above the hero H1 (single-file client export) | threshold: tel: and mailto: links are skipped, and so is anything in header, nav or `[role=banner]` that does not also hold the H1; a header inside the H1's own section or article is not chrome (a hero built as `<header>` or `<section><header>` keeps its eyebrow check); fixtures `tests/fixtures/dom/eyebrow-chrome.html`, `eyebrow-hero-header.html`, `eyebrow-section-header.html` |
| 2026-12 | `banned-font` | Montserrat (mBank, InPost) and Open Sans (Medicover) blocked with P1; one cookie-banner button in a listed face blocked the page (control group, 41 sites: 11 with a P1) | threshold: P1 keeps only the six cited AI signatures, the other 25 families moved to `template-font` (P2); every list and system face needs an h1, 10% of the texts or 25% of the headings |
| 2026-12 | `system-font-only` | One Arial search button on gov.uk | threshold: same usage share as above |
| 2026-12 | `purple-gradient` | Pure and navy blue gradients (#0000ff; craigmod.com) counted as purple, because HSL puts pure blue at 240 and indigo-500 at 239 | threshold: hue is measured in OKLCH (blue 264, indigo 277), range 270-325. A config that overrides `hueMin`/`hueMax` must be converted |
| 2026-12 | `cliche-copy` | "Welcome to GOV.UK", "The details that could unlock the mystery" (BBC), "Plan your journey" | threshold: these three are `weakPatterns` and count only next to another phrase |
| 2026-12 | `glassmorphism` | Small blurred buttons (github.com, a 48px round button on a photo) | threshold: at least 160x80px |
| 2026-12 | `accent-word` | A comment count set in another face inside every h2 (zaufanatrzeciastrona.pl) | threshold: text without letters does not count |
| 2026-12 | `eyebrow-pill` | The first tab of a pill-shaped category bar (ikea.com) | threshold: three or more pills in one row are navigation |
| 2026-12 | (strict preset) | `cliche-copy` and `purple-gradient` as P1 | off: they depend on wording and on a colour range, so they stay P2 in `strict` |

## Reporting a false positive

Open an issue with: the rule id, the URL or a minimal HTML/CSS snippet, the evidence line from
`report.json`, and why the pattern is deliberate here. Screenshots help. Please do not paste private
client material.
