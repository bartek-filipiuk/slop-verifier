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

## Reporting a false positive

Open an issue with: the rule id, the URL or a minimal HTML/CSS snippet, the evidence line from
`report.json`, and why the pattern is deliberate here. Screenshots help. Please do not paste private
client material.
