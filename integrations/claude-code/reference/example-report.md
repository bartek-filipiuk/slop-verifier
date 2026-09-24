# slop-verifier report

Target: `https://bartek-filipiuk.github.io/warsztat-makiety/opus/` + source `opus`  
Preset default · ruleset 2026.09 · banlist 2026.09 · slop-verifier 0.1.0 · viewports desktop 1440x900, mobile 390x844 · 3 source files  
**P1: 1 · P2: 0 · P3: 1** (open findings grouped by rule; fail-on P1)

> This report is a signal for review, not a verdict. No finding does not mean good design, and a finding does not mean the page was made by AI.

## P1 · Typeface from the banlist (`banned-font`)

The strongest single tell of generated pages and free templates: models converge on the same handful of families (Inter, Space Grotesk, Geist, Playfair Display...). The banlist is an opinion about overuse in generated pages, not about the quality of the typefaces.

**Fix:** Pick a pair that fits the business (material, era, tone) and is not on the list. System faces belong only in the fallback part of the stack. If the brand really owns this face, record an exception with the brandbook reference.

<sub>SV-7075a8c2 · confidence high · detect: DOM: the first computed font-family of any element with its own text is on the banlist. Source: the first family of a font declaration, every family in a Google Fonts css2 link, and next/font/google imports. · [docs](https://github.com/bartek-filipiuk/slop-verifier/blob/main/docs/rules/banned-font.md)</sub>

- /warsztat-makiety/opus/ · desktop 1440x900 · `body > a` — `font-family starts with "Manrope" (87 text elements)`
- /warsztat-makiety/opus/ · mobile 390x844 · `body > a` — `font-family starts with "Manrope" (86 text elements)`
- source `opus/index.html:12` — `Google Fonts: Manrope → "Manrope"`
- source `opus/styles.css:16` — `--font: "Manrope", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif → "Manrope"`

## P3 · Grey-list typeface (`grey-font`)

These faces are the usual "distinctive" recommendations in prompting guides and blog posts, so models fall into them as soon as Inter is forbidden. Fine occasionally, a tell when reflexive.

**Fix:** Use it only with a reason tied to the business, and never two grey-list faces together.

<sub>SV-133f20a1 · confidence high · detect: Same as banned-font, against the grey list. · [docs](https://github.com/bartek-filipiuk/slop-verifier/blob/main/docs/rules/grey-font.md)</sub>

- /warsztat-makiety/opus/ · desktop 1440x900, mobile 390x844 · `#top > div > a:nth-of-type(1) > span > span:nth-of-type(2)` — `font-family starts with "IBM Plex Mono" (20 text elements)`
- source `opus/index.html:12` — `Google Fonts: IBM Plex Mono → "IBM Plex Mono"`
